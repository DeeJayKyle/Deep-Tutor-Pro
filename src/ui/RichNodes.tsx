import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Figure } from './Figure';
import { Formula } from './Formula';

/** An equation in the editor; it is changed in its own dialog (RichEditor). */
export function EquationView({ node }: NodeViewProps) {
  const display = node.type.name === 'equationBlock';
  return (
    <NodeViewWrapper as={display ? 'div' : 'span'} className="cursor-pointer" title="Double-click to change">
      <Formula tex={String(node.attrs.tex)} display={display} />
    </NodeViewWrapper>
  );
}
export function PictureView({ node }: NodeViewProps) {
  return (
    <NodeViewWrapper data-drag-handle>
      <Figure id={String(node.attrs.id)} caption={String(node.attrs.caption)} width={Number(node.attrs.width) || 60} />
    </NodeViewWrapper>
  );
}
