import { memo, useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

const COPIED_MS = 1400;

function PreviewPanel({ draft, sections }) {
  const [copied, setCopied] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = (key, text) => {
    navigator.clipboard.writeText(text);
    setCopied(key);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), COPIED_MS);
  };
  const box = (key, label, text, className = '') => <div className={`summary-box ${className}`} key={key}>
    <pre>{text}</pre>
    <button type="button" className="box-copy" title={`Copy ${label}`} aria-label={`Copy ${label}`} onClick={() => copy(key, text)}>{copied === key ? <Check size={14} /> : <Copy size={14} />}</button>
  </div>;

  return <section className="panel preview-panel">
    <div className="panel-heading preview-heading"><div className="panel-title"><div className="step">2</div><div><h2>Review your time logs</h2></div></div><button title="Copy Summary" className="button primary" onClick={() => copy('all', draft)}><Copy size={15} />Copy</button></div>
    <div className="summary-preview">
      {sections.days.map((day) => box(day.date, day.date, day.text))}
      {box('total', 'Weekly Total', sections.total, 'summary-total')}
    </div>
  </section>;
}

export default memo(PreviewPanel);
