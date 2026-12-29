import { navigate } from '../state/router';
import { Tabs } from './kit';

type Mode = 'chat' | 'solve' | 'research' | 'find';

/** The ways to use the assistant, in one place. */
export const AiTabs = ({ value }: { value: Mode }) => (
  <Tabs<Mode>
    value={value}
    onChange={(t) => navigate(t === 'solve' ? '/solve' : `/research/${t}`)}
    tabs={[
      { id: 'chat', label: 'Chat & tasks' },
      { id: 'solve', label: 'Solve & mark' },
      { id: 'research', label: 'Research a topic' },
      { id: 'find', label: 'Find articles & images' },
    ]}
  />
);
