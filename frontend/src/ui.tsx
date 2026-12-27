import { Check, ChevronDown, Sparkles, X, type LucideIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { Catalog } from './api'

export function IconButton({ icon: Icon, label, onClick, disabled, className = '' }: {
  icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean; className?: string
}) {
  return <button type="button" className={'icon hint ' + className} aria-label={label} data-hint={label}
    onClick={onClick} disabled={disabled}><Icon size={19} aria-hidden /></button>
}

export function Dialog({ title, children, close, className = '' }: {
  title: string; children: ReactNode; close: () => void; className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector<HTMLElement>('[data-focus]')?.focus()
    return () => el.close()
  }, [])
  return <dialog ref={ref} aria-labelledby={id} className={'modal ' + className}
    onCancel={e => { e.preventDefault(); close() }}
    onClick={e => { if (e.target === ref.current) close() }}>
    <div className="modal-body">
      <div className="flex items-center justify-between gap-2">
        <h2 id={id}>{title}</h2><IconButton label="Close dialog" icon={X} onClick={close} />
      </div>
      {children}
    </div>
  </dialog>
}

export function Dropdown({ button, label, className, children, disabled }: {
  button: ReactNode; label: string; className: string
  children: (close: () => void) => ReactNode; disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const id = useId()
  const close = () => { setOpen(false); toggle.current?.focus() }
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    ref.current?.querySelector<HTMLElement>('.dropdown button')?.focus()
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  return <div className={'relative ' + className} ref={ref} onKeyDown={e => {
    if (e.key === 'Escape' && open) { e.stopPropagation(); close() }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return setOpen(true)
      const items = Array.from(ref.current!.querySelectorAll<HTMLButtonElement>('.dropdown button'))
      const i = items.indexOf(document.activeElement as HTMLButtonElement)
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
    }
  }}>
    <button type="button" className="trigger" aria-label={label} aria-expanded={open} disabled={disabled}
      aria-controls={open ? id : undefined} onClick={() => setOpen(!open)} ref={toggle}>{button}</button>
    {open && <div className="dropdown" id={id}>{children(close)}</div>}
  </div>
}

export function ModelPicker({ catalog, model, choose, busy }: {
  catalog: Catalog; model: string; choose: (id: string) => void; busy: boolean
}) {
  const selected = catalog.models.find(m => m.id === model)
  return <Dropdown label={'Select model, ' + (selected?.name ?? 'loading')} className="model" disabled={busy || !selected}
    button={<><Sparkles className="accent" size={19} /><span className="truncate">{selected?.name ?? 'Models'}</span>
      <ChevronDown size={16} className="muted" /></>}>
    {close => <>
      <p className="dropdown-title">Free models</p>
      {catalog.models.map(m => <button key={m.id} aria-pressed={m.id === model} onClick={() => { choose(m.id); close() }}>
        <span className="min-w-0">
          <strong className="block truncate font-medium">{m.name}</strong>
          <small className="block truncate">{m.id === 'openrouter/free' ? 'Let OpenRouter choose a free model' : m.id}</small>
        </span>
        {m.id === model && <Check size={17} className="accent shrink-0" />}
      </button>)}
    </>}
  </Dropdown>
}
