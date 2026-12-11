import React from 'react';

function renderInlineBold(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

export function SimpleMarkdown({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const elements: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    elements.push(
      <ul key={`${keyPrefix}-ul`}>
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInlineBold(item)}</li>
        ))}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`empty-${idx}`);
      return;
    }
    if (line.startsWith('### ')) {
      flushList(`h3-${idx}`);
      elements.push(<h3 key={`h3-${idx}`}>{renderInlineBold(line.slice(4))}</h3>);
      return;
    }
    if (line.startsWith('## ')) {
      flushList(`h2-${idx}`);
      elements.push(<h3 key={`h2-${idx}`}>{renderInlineBold(line.slice(3))}</h3>);
      return;
    }
    if (line.startsWith('- ') || line.startsWith('* ')) {
      listItems.push(line.slice(2));
      return;
    }
    flushList(`p-${idx}`);
    elements.push(<p key={`p-${idx}`}>{renderInlineBold(line)}</p>);
  });

  flushList('end');

  return <div className="markdown-box">{elements}</div>;
}
