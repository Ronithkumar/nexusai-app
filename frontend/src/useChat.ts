import { useEffect, useRef, useState } from 'react'
import { api, ApiError, conversation, stream, type Chat, type Message, type Prompt } from './api'

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export function useChat(report: (error: unknown) => void) {
  const [chat, setChat] = useState<Chat>()
  const [draft, updateDraft] = useState('')
  const draftRevision = useRef(0)
  function setDraft(value: string) {
    draftRevision.current++
    updateDraft(value)
  }
  const [editing, edit] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [version, setVersion] = useState(0)
  const abort = useRef<AbortController>(undefined)
  const generation = useRef(0)
  const refresh = () => setVersion(n => n + 1)
  const resetDraft = () => { edit(undefined); setDraft('') }

  function reset() {
    generation.current++
    abort.current?.abort()
    abort.current = undefined
    setChat(undefined)
    setBusy(false)
    setLoading(false)
    resetDraft()
  }

  async function open(id: string) {
    const run = ++generation.current
    setLoading(true)
    try {
      const result = await conversation(id)
      if (run !== generation.current) return
      resetDraft()
      setChat(result)
    } catch (e) { if (run === generation.current) report(e) }
    finally { if (run === generation.current) setLoading(false) }
  }

  async function earlier() {
    if (!chat?.previousCursor) return
    const run = generation.current
    setLoading(true)
    try {
      const older = await conversation(chat.id, chat.previousCursor)
      if (run === generation.current) setChat({ ...chat, messages: [...older.messages, ...chat.messages], previousCursor: older.previousCursor })
    } catch (e) { if (run === generation.current) report(e) }
    finally { if (run === generation.current) setLoading(false) }
  }

  // A reload may find a turn still running on another connection.
  const pending = chat?.messages.at(-1)?.status === 'streaming'
  useEffect(() => {
    if (!chat || !pending || busy || loading) return
    let active = true
    const timer = setTimeout(() => {
      conversation(chat.id).then(result => { if (active) setChat(result) })
        .catch(e => { if (active) report(e) })
    }, 2500)
    return () => { active = false; clearTimeout(timer) }
  }, [chat, busy, loading, pending, report])

  async function send(prompt: Prompt) {
    if (busy || loading || pending || abort.current) return
    const run = ++generation.current
    const controller = new AbortController()
    abort.current = controller
    const revision = draftRevision.current
    function restoreDraft() {
      if (!prompt.content || revision !== draftRevision.current) return
      updateDraft(prompt.content)
      edit(prompt.editId)
    }
    setBusy(true)
    let target = chat
    let submitted = false
    let failure: unknown
    try {
      target ??= (await api<{ conversation: Chat }>('/conversations', 'POST', {})).conversation
      if (run !== generation.current) return
      setChat(target)
      if (controller.signal.aborted) return
      const replace = prompt.editId ?? prompt.regenerateId
      const list = replace ? target.messages.slice(0, target.messages.findIndex(m => m.id === replace)) : [...target.messages]
      if (prompt.content) {
        list.push({ id: 'draft', content: prompt.content, role: 'user', status: 'complete' })
        if (revision === draftRevision.current) updateDraft('')
        edit(undefined)
      }
      const waiting: Message = { id: 'reply', role: 'assistant', model: prompt.model, content: '', status: 'streaming' }
      setChat({ ...target, messages: [...list, waiting] })
      submitted = true
      await stream(target.id, prompt, controller.signal, text => {
        if (run !== generation.current) return
        setChat(old => old && ({ ...old, messages: old.messages.map(m => m.id === 'reply' ? { ...m, content: m.content + text } : m) }))
      })
    } catch (e) {
      if (!controller.signal.aborted) failure = e
    } finally {
      if (run === generation.current && target && submitted) {
        try {
          // A client abort can race the transaction that persists the last token.
          let result = await conversation(target.id)
          for (let i = 0; i < 4 && result.messages.at(-1)?.status === 'streaming'; i++) {
            await delay(120 * (i + 1))
            result = await conversation(target.id)
          }
          if (run === generation.current) {
            setChat(result)
            if (result.messages.at(-1)?.id === target.messages.at(-1)?.id) restoreDraft()
          }
        } catch (e) {
          if (run === generation.current) {
            setChat(target)
            // A failed read after a completed stream is not a failed submission.
            if (failure instanceof ApiError && (failure.status < 500 || failure.code === 'PROVIDER_UNCONFIGURED')) restoreDraft()
            failure ??= e
          }
        }
      }
      if (run === generation.current) {
        abort.current = undefined
        setBusy(false)
        refresh()
        if (failure) {
          if (failure instanceof ApiError && failure.status === 404) reset()
          report(failure)
        }
      }
    }
  }

  return { chat, draft, setDraft, busy, pending, loading, edit, editing, version, refresh, reset, open, send, earlier,
    stop: () => abort.current?.abort(), cancelEdit: resetDraft,
    rename: (id: string, title: string) => setChat(old => old?.id === id ? { ...old, title } : old) }
}
