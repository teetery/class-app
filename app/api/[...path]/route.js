import { handle } from '@/lib/server/api'

// Everything under /api is handled by lib/server/api.js.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function run(request, { params }) {
  const { path } = await params
  return handle(request, path)
}

export { run as GET, run as POST, run as PATCH, run as PUT, run as DELETE }
