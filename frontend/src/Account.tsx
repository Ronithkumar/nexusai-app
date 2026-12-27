import { useState, type FormEvent } from 'react'
import { Eye, EyeOff, LogOut, Trash2 } from 'lucide-react'
import { api, ApiError, describe, type Catalog, type Theme, type User } from './api'
import { Dialog, IconButton } from './ui'

export function Auth({ initial, success, close }: {
  initial: 'login' | 'register'; success: (user: User) => void; close: () => void
}) {
  const [register, setRegister] = useState(initial === 'register')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [visible, show] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const fields = Object.fromEntries(new FormData(event.currentTarget))
      const { user } = await api<{ user: User }>(register ? '/auth/register' : '/auth/login', 'POST', fields)
      success(user)
    } catch (e) { setError(describe(e)) }
    finally { setBusy(false) }
  }
  return <Dialog title={register ? 'Create your account' : 'Welcome back'} close={() => !busy && close()}>
    <p className="muted text-sm mt-2">{register ? 'Choose a model, start chatting and keep your history in one place.' : 'Sign in to continue to NexusAI.'}</p>
    <form onSubmit={submit} className="fields">
      {register && <label>Display name<input name="name" autoComplete="name" maxLength={64} placeholder="Your name" required data-focus /></label>}
      <label>Email<input type="email" name="email" autoComplete="email" maxLength={254} placeholder="you@example.com" required data-focus /></label>
      <label>Password
        <span className="password">
          <input type={visible ? 'text' : 'password'} name="password" required minLength={12} maxLength={128}
            autoComplete={register ? 'new-password' : 'current-password'} placeholder={register ? 'At least 12 characters' : 'Enter your password'} />
          <IconButton label={visible ? 'Hide password' : 'Show password'} icon={visible ? EyeOff : Eye} onClick={() => show(!visible)} />
        </span>
      </label>
      {error && <p className="danger" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}</button>
    </form>
    <p className="text-center muted text-sm mt-6">{register ? 'Already have an account? ' : 'New to NexusAI? '}
      <button className="text-link" disabled={busy} onClick={() => { setError(''); show(false); setRegister(!register) }}>{register ? 'Sign in' : 'Create account'}</button>
    </p>
  </Dialog>
}

export function Settings({ user, catalog, theme, save, close, logout, clear, guestModel, expired }: {
  expired: (error: ApiError) => void
  user: User | null; catalog: Catalog; theme: Theme; close: () => void; guestModel: string
  save: (changes: Pick<User, 'name' | 'theme' | 'defaultModel'>) => Promise<void>
  logout: () => Promise<void>; clear: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [style, setStyle] = useState(theme)
  async function run(action: () => Promise<void>) {
    setBusy(true)
    try { await action() } catch (e) {
      if (e instanceof ApiError && e.status === 401) expired(e)
      else setError(describe(e))
    }
    finally { setBusy(false) }
  }
  return <Dialog title="Settings" close={() => !busy && close()}>
    <form className="fields" onSubmit={e => {
      e.preventDefault()
      const values = new FormData(e.currentTarget)
      void run(() => save({ name: String(values.get('name') ?? ''), theme: style, defaultModel: String(values.get('model') || '') || null }))
    }}>
      {user && <>
        <p className="muted truncate">{user.email}</p>
        <label>Display name<input data-focus name="name" defaultValue={user.name} maxLength={64} required /></label>
      </>}
      <label>Default model
        <select name="model" defaultValue={user ? user.defaultModel ?? '' : guestModel}>
          <option value="">Use app default</option>
          {catalog.models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      <fieldset>
        <legend>Appearance</legend>
        <div className="flex gap-2 mt-2">
          {(['light','dark'] as const).map(t => <button className="secondary flex-1 capitalize" type="button" key={t}
            aria-pressed={t === style} onClick={() => setStyle(t)}>{t === 'light' ? 'Light' : 'Dark'}</button>)}
        </div>
      </fieldset>
      {error && <p className="danger" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
      {user && <div className="setting-actions">
        <button type="button" disabled={busy} onClick={() => void run(logout)}><LogOut size={16} />Sign out</button>
        <button type="button" disabled={busy} className="danger" onClick={clear}><Trash2 size={16}/>Delete all chats</button>
      </div>}
    </form>
  </Dialog>
}
