import { useState, useLayoutEffect, useRef, lazy, Suspense, memo, type ReactNode, type RefObject } from 'react'
import { ArrowDown, ArrowUp, BookOpen, CirclePlus, LoaderCircle, Pencil, RefreshCw, Square, X } from 'lucide-react'
import { type Catalog, type Message } from './api'
import { IconButton } from './ui'
import { CopyButton } from './CopyButton'
import { Orb } from './Orb'
import { Suggestions } from './Prompts'
import type { useChat } from './useChat'

const Markdown = lazy(() => import('./Markdown'))
const Answer = memo(function Answer({ text }: { text: string }) {
  return <Suspense fallback={<div className="whitespace-pre-wrap">{text}</div>}><Markdown text={text}/></Suspense>
})

interface Props {
  setup: ReactNode
  session: ReturnType<typeof useChat>
  input: RefObject<HTMLTextAreaElement | null>
  catalog: Catalog
  model: string
  submit: () => void
  library: (i: number) => void
  alert: (msg: string) => void
}

function Messages({ session, input, catalog, model }: Props) {
  const area = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const [showDown, setShowDown] = useState(false)
  const { chat, busy, pending, loading } = session
  const last = chat?.messages.at(-1)
  function down() {
    const el = area.current!
    el.scrollTop = el.scrollHeight
    pinned.current = true
    setShowDown(false)
  }
  useLayoutEffect(() => { down() }, [chat?.id, busy])
  useLayoutEffect(() => {
    if (pinned.current) down()
  }, [last])
  function edit(m: Message) {
    session.setDraft(m.content)
    session.edit(m.id)
    input.current?.focus()
  }
  return <div className="messages" ref={area} onScroll={e => {
    const el = e.currentTarget
    pinned.current = el.scrollHeight - el.clientHeight - el.scrollTop < 64
    setShowDown(!pinned.current)
  }}>
    <div className="thread" aria-label="Conversation">
      {chat?.previousCursor && <button className="text-link" disabled={loading || busy} onClick={session.earlier}>Load earlier messages</button>}
      {chat?.messages.map(m => <article key={m.id} className={m.role} aria-label={m.role === 'user' ? 'You' : 'NexusAI'}>
        {m.role === 'user' ? <div className="bubble">{m.content}</div> : <>
          <div className="message-brand"><img src="/nexus.svg" width={23} height={23} alt="" />NexusAI
            <small>{catalog.models.find(item => item.id === m.model)?.name ?? m.model}</small>
          </div>
          {m.status === 'streaming' ? <div className="whitespace-pre-wrap">
            {m.content || <span className="muted text-sm">Thinking</span>}<span className="pulse" />
          </div> : <Answer text={m.content} />}
          {m.status === 'stopped' && <p className="muted text-sm mt-2">Generation stopped</p>}
          {m.status === 'error' && <p className="danger text-sm mt-2">Response incomplete</p>}
        </>}
        {m.status !== 'streaming' && <div className="message-actions">
          {m.content && <CopyButton text={m.content} />}
          {m.role === 'user' ? <IconButton label="Edit message" icon={Pencil} disabled={busy || loading || pending} onClick={() => edit(m)} />
            : m === last && <IconButton label="Regenerate response" icon={RefreshCw} disabled={busy || loading || pending || !!session.editing || !catalog.configured || !model}
              onClick={() => void session.send({ regenerateId: m.id, model })} />}
        </div>}
      </article>)}
    </div>
    {showDown && <IconButton className="jump" label="Jump to latest" icon={ArrowDown} onClick={down} />}
  </div>
}

export function Workspace(props: Props) {
  const { session, input, catalog, model, submit, library, alert } = props
  const { busy, draft, editing, loading, pending } = session
  const empty = !session.chat?.messages.length
  const file = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = '0'
    el.style.height = el.scrollHeight + 'px'
  }, [input, draft, empty])

  async function attach(f?: File) {
    if (!f) return
    if (f.size > 32000) return alert('Choose a smaller text file. A message can contain up to 8,000 characters.')
    try {
      const contents = await f.text()
      if (!contents.trim() || /[\u0000\ufffd]/.test(contents)) return alert('Choose a non-empty UTF-8 text file.')
      const value = (input.current?.value ? input.current.value + '\n\n' : '') + f.name + '\n' + contents + '\n\n'
      if (value.length > 8000) return alert('This file would exceed the 8,000 character message limit.')
      session.setDraft(value)
      input.current?.focus()
    } catch { alert('Could not read that file. Try pasting the text instead.') }
  }

  return <div className={'workspace ' + (empty ? 'home' : 'ongoing')}>
    <span className="sr-only" role="status">{busy || pending ? 'Generating response' : loading ? 'Loading chat' : empty ? 'New chat' : 'Conversation loaded'}</span>
    {!empty && <Messages {...props} />}
    {loading && <div className="loading"><LoaderCircle className="animate-spin" size={20}/>Loading chat…</div>}
    <div className="composer-wrap">
      {empty && <div className="welcome">
        <Orb />
        <h1>How can I help you today?</h1>
      </div>}
      {props.setup}
      <form className="composer" onSubmit={e => { e.preventDefault(); submit() }}>
        {editing && <div className="edit-warning">Editing replaces this message and all replies after it.
          <IconButton label="Cancel edit" icon={X} onClick={session.cancelEdit} />
        </div>}
        <textarea aria-label="Message NexusAI" placeholder="Ask NexusAI anything..." ref={input} value={draft}
          onChange={e => session.setDraft(e.target.value)} rows={1} maxLength={8000} readOnly={loading}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() }
            if (e.key === 'Escape' && editing) session.cancelEdit()
          }} />
        <div className="composer-tools">
          <input type="file" hidden accept=".txt,.md,.csv,.json,.ts,.js,.py,.css,.html,.xml,.sql" ref={file}
            onChange={e => { void attach(e.target.files?.[0]); e.target.value = '' }} />
          <IconButton icon={CirclePlus} label="Insert text from file" onClick={() => file.current?.click()} />
          <span className="divider" />
          <button type="button" className="prompt-tool" onClick={() => library(0)}><BookOpen size={17} />Prompts</button>
          <div className="ml-auto flex gap-3 items-center">
            {draft.length > 7200 && <small>{draft.length}/8000</small>}
            {busy ? <button type="button" className="send" key="stop" aria-label="Stop generating" onClick={session.stop}><Square fill="currentColor" size={15}/></button>
              : <button type="submit" key="send" className="send" aria-label={editing ? 'Save and resend' : 'Send message'}
                disabled={!draft.trim() || loading || pending || !catalog.configured || !model}><ArrowUp strokeWidth={2.3} size={22}/></button>}
          </div>
        </div>
      </form>
      {empty && <Suggestions choose={library} />}
    </div>
  </div>
}
