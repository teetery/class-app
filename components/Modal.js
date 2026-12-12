'use client'

import { useEffect } from 'react'
import Icon from '@/components/Icon'

// A simple pop-up: closes with Escape, the close button, or a click outside.
export default function Modal({ title, onClose, children, wide = false }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal card stack ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2 className="card-title">{title}</h2>
          <button type="button" className="btn btn-quiet btn-small btn-icon" aria-label="Close" onClick={onClose}>
            <Icon name="xmark" />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
