'use client'

import { useState } from 'react'
import Icon from '@/components/Icon'

// Copies text to the clipboard, with a fallback for browsers that won't allow it, and says so.
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      /* not allowed */
    }
    ta.remove()
    return ok
  }
}

export default function CopyButton({ text, label, className = 'btn btn-secondary btn-small' }) {
  const [state, setState] = useState('idle') // idle | copied | failed
  async function go() {
    setState((await copyText(typeof text === 'function' ? text() : text)) ? 'copied' : 'failed')
    setTimeout(() => setState('idle'), 2200)
  }
  return (
    <button type="button" className={className} onClick={go}>
      <Icon name={state === 'copied' ? 'check' : 'copy'} />
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Select and copy it by hand' : label}
    </button>
  )
}
