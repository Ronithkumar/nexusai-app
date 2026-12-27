import { isValidElement, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import hljs from 'highlight.js/lib/core'
import js from 'highlight.js/lib/languages/javascript'
import ts from 'highlight.js/lib/languages/typescript'
import python from 'highlight.js/lib/languages/python'
import json from 'highlight.js/lib/languages/json'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import xml from 'highlight.js/lib/languages/xml'
import sql from 'highlight.js/lib/languages/sql'
import java from 'highlight.js/lib/languages/java'
import { CopyButton } from './CopyButton'

for (const [id, def] of Object.entries({ javascript: js, typescript: ts, python, json, bash, css, xml, sql, java })) {
  hljs.registerLanguage(id, def)
}

function CodeBlock({ children }: { children?: ReactNode }) {
  if (!isValidElement<{ children?: ReactNode; className?: string }>(children)) return <pre>{children}</pre>
  const code = String(children.props.children ?? '').replace(/\n$/, '')
  const lang = children.props.className?.match(/^language-([\w+-]+)$/)?.[1] ?? 'text'
  // Only the escaped HTML produced by the bundled highlighter reaches this sink.
  const html = hljs.getLanguage(lang) && code.length <= 24000
    ? hljs.highlight(code, { language: lang, ignoreIllegals: true }).value : null
  return <div className="code-block">
    <div>{lang}<CopyButton text={code} label="Copy code" /></div>
    <pre>{html === null ? <code>{code}</code> : <code dangerouslySetInnerHTML={{ __html: html }} />}</pre>
  </div>
}

export default function Markdown({ text }: { text: string }) {
  return <div className="markdown">
    <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={{
      pre: CodeBlock,
      table: ({children}) => <div className="table-wrap"><table>{children}</table></div>,
      img: ({alt}) => <span>{alt}</span>,
      a: ({href, children}) => /^https?:\/\//i.test(href ?? '')
        ? <a href={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a> : <span>{children}</span>
    }}>{text}</ReactMarkdown>
  </div>
}
