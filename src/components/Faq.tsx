import { useId } from "react";

export function Faq({ items }: { items: [string, string][] }) {
  const group = useId();
  return (
    <div>
      {items.map(([question, answer]) => (
        <details className="faq-item" name={group} key={question}>
          <summary className="faq-q">
            {question}
            <span className="pm" aria-hidden="true">
              +
            </span>
          </summary>
          <div className="faq-a">{answer}</div>
        </details>
      ))}
    </div>
  );
}
