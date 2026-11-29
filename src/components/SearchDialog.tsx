import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  buildIndex,
  kindLabel,
  MAX_QUERY,
  prepare,
  search,
  type SearchHit,
  type SearchTarget,
  type Segment,
} from '../content/search';
import { T } from '../i18n';
import '../styles-search.css';

const SHOWN = 50;
const EXAMPLES = [T('基本块'), 'SSA', T('栈帧'), T('寄存器分配')];

function Marked({ parts }: { parts: Segment[] }) {
  return (
    <>
      {parts.map((part, index) => (part.hit ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>))}
    </>
  );
}

export default function SearchDialog({
  open,
  notes,
  onClose,
  onOpen,
}: {
  open: boolean;
  notes: Partial<Record<string, string>>;
  onClose: () => void;
  onOpen: (target: SearchTarget) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const id = useId();
  // Built while the dialog is open only; the reader's notes never leave this browser.
  const prepared = useMemo(() => (open ? prepare(buildIndex(notes)) : []), [open, notes]);
  const result = useMemo(() => search(prepared, query, SHOWN), [prepared, query]);
  const current = Math.min(active, Math.max(0, result.hits.length - 1));
  const optionId = (index: number) => `${id}-option-${index}`;

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) {
      node.showModal();
      input.current?.select();
    } else if (!open && node.open) node.close();
  }, [open]);
  useEffect(() => {
    if (result.hits.length) document.getElementById(`${id}-option-${current}`)?.scrollIntoView({ block: 'nearest' });
  }, [current, result, id]);

  function choose(hit: SearchHit) {
    dialog.current?.close();
    onOpen(hit.entry.target);
  }
  function change(text: string) {
    setQuery(text.slice(0, MAX_QUERY));
    setActive(0);
  }
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    const count = result.hits.length;
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' && count) {
      event.preventDefault();
      setActive((current + 1) % count);
    } else if (event.key === 'ArrowUp' && count) {
      event.preventDefault();
      setActive((current - 1 + count) % count);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (result.hits[current]) choose(result.hits[current]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      dialog.current?.close();
    }
  }

  const trimmed = query.trim();
  return (
    <dialog
      ref={dialog}
      className="search-dialog"
      aria-labelledby={`${id}-title`}
      onClose={onClose}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog itself; the panel fills the rest.
        if (event.target === dialog.current) dialog.current.close();
      }}
    >
      <div className="search-panel">
        <div className="search-head">
          <label id={`${id}-title`} htmlFor={`${id}-input`}>
            {T('全站搜索')}
          </label>
          <button className="text-button" onClick={() => dialog.current?.close()}>
            {T('关闭')}
          </button>
        </div>
        <div className="search-field">
          <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16">
            <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <path d="m11 11 3.5 3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <input
            ref={input}
            id={`${id}-input`}
            type="search"
            role="combobox"
            aria-expanded={result.hits.length > 0}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={result.hits.length ? optionId(current) : undefined}
            aria-describedby={`${id}-status`}
            value={query}
            maxLength={MAX_QUERY}
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            placeholder={T('实验、术语、讲解或自己的笔记')}
            onChange={(event) => change(event.target.value)}
            onKeyDown={keys}
          />
        </div>
        <p id={`${id}-status`} className="search-status" role="status">
          {!trimmed
            ? T('输入一个词，在全部实验、术语表、汇编附录和你的笔记里查找。')
            : !result.total
              ? T('没有找到“{#0}”。换个说法试试，或者只留下其中一个词。', trimmed)
              : result.total > result.hits.length
                ? T('找到 {#0} 处，先列出最相关的 {#1} 处；多输入一个词可以缩小范围。', result.total, result.hits.length)
                : T('找到 {#0} 处。', result.total)}
        </p>
        {!trimmed && (
          <div className="search-examples">
            <span>{T('例如：')}</span>
            {EXAMPLES.map((example) => (
              <button
                key={example}
                className="search-chip"
                onClick={() => {
                  change(example);
                  input.current?.focus();
                }}
              >
                {example}
              </button>
            ))}
          </div>
        )}
        <ul id={`${id}-list`} className="search-results" role="listbox" aria-label={T('搜索结果')}>
          {result.hits.map((hit, index) => (
            <li
              key={hit.entry.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === current}
              className={index === current ? 'active' : ''}
              onPointerMove={() => index !== current && setActive(index)}
              onClick={() => choose(hit)}
            >
              <span className="search-meta">
                <b>{kindLabel(hit.entry.kind)}</b>
                <span>{hit.entry.place}</span>
              </span>
              <span className="search-title">
                <Marked parts={hit.title} />
              </span>
              <span className="search-snippet">
                <Marked parts={hit.snippet} />
              </span>
            </li>
          ))}
        </ul>
        <p className="search-foot">
          <span className="search-keys">{T('↑ ↓ 选择 · Enter 打开 · Esc 关闭')}</span>
          <span>{T('搜索在本机完成，笔记不会离开这个浏览器。')}</span>
        </p>
      </div>
    </dialog>
  );
}
