'use client'

import { QRCodeSVG } from 'qrcode.react'
import Icon from '@/components/Icon'

// The top of a class screen, the same on the instructor's control panel and on the projector: the session's title at the
// left (with whether it's live and which section), and at the right how many students are here, how many answers are in,
// and a QR code for the class site. The control panel passes its tool buttons as children; the projector passes none.
export default function ClassHeader({ run, isQuiz = false, here, answersIn, siteUrl, qrSize = 76, children }) {
  const live = run.status === 'live'
  return (
    <header className="control-bar">
      <div className="control-left">
        <div className="control-id">
          <span className={`chip ${live ? 'chip-live' : 'chip-ended'}`}>{live ? 'Live' : 'Ended'}</span>
          {isQuiz && <span className="chip chip-quiz">Quiz</span>}
          <span className="muted">{run.section.name}</span>
        </div>
        <h1 className="control-session">{run.title}</h1>
        {children && <div className="control-tools">{children}</div>}
      </div>
      <div className="control-right">
        <span className="control-stat" title="Students here">
          <Icon name="users" label="Students here" /> <strong>{here}</strong>
        </span>
        <span className="control-stat" title="Answers in for this question">
          <Icon name="check" label="Answers in" /> <strong>{answersIn}</strong>
        </span>
        {siteUrl && (
          <span className="control-qr" title="Scan to open the class site">
            <QRCodeSVG value={siteUrl} size={qrSize} marginSize={0} />
          </span>
        )}
      </div>
    </header>
  )
}
