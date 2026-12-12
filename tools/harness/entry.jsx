import { createRoot } from 'react-dom/client'
import ThemeSync from '@/components/ThemeSync'
import { defineRoute, matchRoute, useLocation } from './stubs/router-core.js'
import Home from '@/app/page'
import Login from '@/app/login/page'
import ClassList from '@/app/class/page'
import ClassRun from '@/app/class/[runId]/page'
import Record from '@/app/record/page'
import Settings from '@/app/settings/page'
import Instructor from '@/app/instructor/page'
import InstructorSettings from '@/app/instructor/settings/page'
import CourseGradebook from '@/app/instructor/course/page'
import RunControl from '@/app/instructor/runs/[runId]/page'
import Grades from '@/app/instructor/[id]/grades/page'
import SessionEditor from '@/app/instructor/[id]/page'
import Present from '@/app/present/[runId]/page'

defineRoute('/', Home)
defineRoute('/login', Login)
defineRoute('/class', ClassList)
defineRoute('/class/[runId]', ClassRun)
defineRoute('/record', Record)
defineRoute('/settings', Settings)
defineRoute('/instructor', Instructor)
defineRoute('/instructor/settings', InstructorSettings)
defineRoute('/instructor/course', CourseGradebook)
defineRoute('/instructor/runs/[runId]', RunControl)
defineRoute('/instructor/[id]/grades', Grades)
defineRoute('/instructor/[id]', SessionEditor)
defineRoute('/present/[runId]', Present)

function App() {
  useLocation()
  const m = matchRoute(window.location.pathname)
  return (
    <>
      <ThemeSync />
      {m ? <m.Comp key={window.location.pathname} /> : <p style={{ padding: 40 }}>No page at {window.location.pathname}</p>}
    </>
  )
}
createRoot(document.getElementById('root')).render(<App />)
