import { useState } from 'react'
import { Check, Copy, TriangleAlert } from 'lucide-react'
import { IconButton } from './ui'

export function CopyButton({ text, label = 'Copy message' }: { text: string; label?: string }) {
  const [status, set] = useState('')
  async function copy() {
    try { await navigator.clipboard.writeText(text); set('Copied') }
    catch { set('Copy failed') }
    setTimeout(() => set(''), 2000)
  }
  return <>
    <IconButton label={status || label} icon={!status ? Copy : status === 'Copied' ? Check : TriangleAlert} onClick={copy} />
    <span className="sr-only" role="status">{status}</span>
  </>
}
