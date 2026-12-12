'use client'

import { useRef, useState } from 'react'
import Icon from '@/components/Icon'
import { prepareImage, uploadImage } from '@/lib/imageUpload'

// Two buttons for the question's stem: add a table, add a picture.
export default function StemTools({ onTable, onImage, hasImage = false }) {
  const file = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function pick(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setBusy(true)
    setError('')
    try {
      onImage(await uploadImage(await prepareImage(f)))
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  return (
    <span className="stem-tools">
      <button type="button" className="btn btn-secondary btn-small" onClick={onTable} title="Put a table in the question">
        <Icon name="table-list" /> Add table
      </button>
      <button type="button" className="btn btn-secondary btn-small" disabled={busy} onClick={() => file.current?.click()} title="Show a picture with the question">
        <Icon name="image" /> {busy ? 'Uploading…' : hasImage ? 'Change image' : 'Add image'}
      </button>
      <input ref={file} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={pick} />
      {error && <span className="error small" role="alert">{error}</span>}
    </span>
  )
}
