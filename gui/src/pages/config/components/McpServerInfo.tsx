/**
 * A notice about an MCP server, as text. Notices carry names the server chose,
 * so nothing in them is ever read as HTML. Only the install guides the editor
 * itself names become links.
 */
const GUIDES = [
  "https://docs.astral.sh/uv/getting-started/installation/",
  "https://docs.npmjs.com/downloading-and-installing-node-js-and-npm",
];

export function McpServerInfo({ text }: { text: string }) {
  const guide = GUIDES.find((url) => text.endsWith(`guide: ${url}`));
  if (!guide) {
    return <span className="text-xs break-words">{text}</span>;
  }
  return (
    <span className="text-xs break-words">
      {text.slice(0, -guide.length)}
      <a href={guide} onClick={(e) => e.stopPropagation()}>
        {guide}
      </a>
    </span>
  );
}
