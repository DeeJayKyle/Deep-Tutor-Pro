// A small stand-in for a Supabase project with supabase/migrations applied:
// sign-in, the two tables with each person's own rows, and sync_push.

interface Item { user_id: string; kind: string; id: string; rev: number; data: string | null; deleted_at: string | null }
interface User { id: string; email: string; password: string }
export interface Answer { status: number; json: unknown }

const KINDS = ['programmes', 'classes', 'units', 'notes', 'references', 'papers', 'formats', 'bank', 'settings'];

export class FakeSupabase {
  users: User[] = [];
  spaces = new Map<string, { epoch: string; rev: number }>();
  items: Item[] = [];
  tokens = new Map<string, string>();
  refresh = new Map<string, string>();
  /** Every body that was sent, to look for what must never leave the device. */
  sent: string[] = [];
  codes = new Map<string, string>();
  confirmEmail = false;
  /** Runs before a push is handled, as another device that is quicker. */
  beforePush: (() => void) | null = null;
  private n = 0;

  private session(u: User) {
    this.n += 1;
    const access_token = `access-${this.n}`;
    const refresh_token = `refresh-${this.n}`;
    this.tokens.set(access_token, u.id);
    this.refresh.set(refresh_token, u.id);
    return { access_token, refresh_token, expires_in: 3600, token_type: 'bearer', user: { id: u.id, email: u.email } };
  }

  handle(method: string, address: string, headers: Record<string, string>, body: string): Answer {
    const url = new URL(address);
    const path = url.pathname;
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    if (body) this.sent.push(body);
    if (!h.apikey) return { status: 401, json: { message: 'No API key found in request' } };
    const input = body ? (JSON.parse(body) as Record<string, any>) : {};
    const fail = (status: number, error_code: string) => ({ status, json: { error_code, msg: error_code } });
    const byEmail = this.users.find((u) => u.email === input.email);
    if (path === '/auth/v1/signup') {
      if (byEmail) return fail(422, 'user_already_exists');
      const u = { id: `00000000-0000-4000-8000-${String(this.users.length + 1).padStart(12, '0')}`, email: input.email, password: input.password };
      this.users.push(u);
      return { status: 200, json: this.confirmEmail ? { id: u.id, email: u.email } : this.session(u) };
    }
    if (path === '/auth/v1/token') {
      if (url.searchParams.get('grant_type') === 'password') return byEmail && byEmail.password === input.password ? { status: 200, json: this.session(byEmail) } : fail(400, 'invalid_credentials');
      const id = this.refresh.get(input.refresh_token);
      this.refresh.delete(input.refresh_token);
      const u = this.users.find((x) => x.id === id);
      return u ? { status: 200, json: this.session(u) } : fail(400, 'refresh_token_not_found');
    }
    if (path === '/auth/v1/recover') {
      if (byEmail) this.codes.set(input.email, '123456');
      return { status: 200, json: {} };
    }
    if (path === '/auth/v1/verify') return byEmail && this.codes.get(input.email) === input.token ? { status: 200, json: this.session(byEmail) } : fail(403, 'otp_expired');

    const me = this.tokens.get((h.authorization ?? '').replace('Bearer ', ''));
    if (!me) return { status: 401, json: { code: 'PGRST301', message: 'JWT expired' } };
    if (path === '/auth/v1/logout') return { status: 204, json: null };
    if (path === '/auth/v1/user') {
      this.users.find((u) => u.id === me)!.password = input.password;
      return { status: 200, json: {} };
    }
    const space = this.spaces.get(me);
    if (path === '/rest/v1/workspaces') {
      if (method === 'POST') {
        if (space) return { status: 409, json: { code: '23505', message: 'duplicate key' } };
        const made = { epoch: `epoch-${(this.n += 1)}`, rev: 0 };
        this.spaces.set(me, made);
        return { status: 201, json: [{ epoch: made.epoch }] };
      }
      if (method === 'DELETE') {
        this.spaces.delete(me);
        this.items = this.items.filter((i) => i.user_id !== me);
        return { status: 204, json: null };
      }
      return { status: 200, json: space ? [{ epoch: space.epoch }] : [] };
    }
    const mine = this.items.filter((i) => i.user_id === me).sort((a, b) => a.rev - b.rev);
    if (path === '/rest/v1/workspace_items') {
      const q = url.searchParams.get('rev') ?? '';
      if (q.startsWith('gt.')) return { status: 200, json: mine.filter((i) => i.rev > Number(q.slice(3))).slice(0, 1000).map(({ kind, id, rev, data }) => ({ kind, id, rev, size: data?.length ?? 0 })) };
      const revs = q.slice(4, -1).split(',').map(Number);
      return { status: 200, json: mine.filter((i) => revs.includes(i.rev)).map(({ user_id: _u, ...i }) => i) };
    }
    if (path === '/rest/v1/rpc/sync_push') {
      const before = this.beforePush;
      this.beforePush = null;
      before?.();
      if (!space || space.epoch !== input.copy) return { status: 410, json: { code: 'PT410', message: 'This cloud copy was deleted.' } };
      if (input.changes.some((c: Item) => !KINDS.includes(c.kind))) return { status: 400, json: { code: '23514', message: 'violates check constraint' } };
      const saved: object[] = [];
      const conflicts: object[] = [];
      for (const c of input.changes) {
        const held = this.items.find((i) => i.user_id === me && i.kind === c.kind && i.id === c.id);
        if ((held?.rev ?? 0) !== c.base) {
          conflicts.push({ kind: c.kind, id: c.id });
          continue;
        }
        this.put(me, c.kind, c.id, c.data, c.deleted_at);
        saved.push({ kind: c.kind, id: c.id, rev: space.rev });
      }
      return { status: 200, json: { saved, conflicts } };
    }
    return { status: 404, json: { message: path } };
  }

  put(user: string, kind: string, id: string, data: string | null, deleted_at: string | null = null): void {
    const space = this.spaces.get(user)!;
    space.rev += 1;
    this.items = this.items.filter((i) => !(i.user_id === user && i.kind === kind && i.id === id));
    this.items.push({ user_id: user, kind, id, rev: space.rev, data, deleted_at });
  }
  read(kind: string, id: string): any {
    const data = this.items.find((i) => i.kind === kind && i.id === id)?.data;
    return data ? JSON.parse(data) : null;
  }
}
