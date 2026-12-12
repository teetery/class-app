import { promptBlocks } from '@/lib/promptBlocks'

// A question stem: sentences, any table written in it, and the question's picture. A stem with only a sentence renders just
// like plain text did (one element with the class given), so it fits wherever the stem was shown before.
export default function Prompt({ text, image = null, as: Tag = 'p', className = '' }) {
  let first = true
  return (
    <>
      {promptBlocks(text).map((b, i) => {
        if (b.type === 'table') return <PromptTable key={i} t={b} />
        const El = first ? Tag : 'p'
        const cls = first ? className : 'prompt-more'
        first = false
        return <El key={i} className={cls}>{b.text}</El>
      })}
      {image && (
        <figure className="q-figure">
          <img src={`/api/images/${image}`} alt="A picture that goes with this question" loading="lazy" />
        </figure>
      )}
    </>
  )
}

function PromptTable({ t }) {
  return (
    <div className="q-table-wrap">
      <table className="q-table">
        {t.header && (
          <thead>
            <tr>
              {t.header.map((c, i) => (
                <th key={i} scope="col" style={{ textAlign: t.align[i] }}>{c}</th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {t.rows.map((r, ri) => (
            <tr key={ri}>
              {r.map((c, i) => (
                <td key={i} style={{ textAlign: t.align[i] }}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
