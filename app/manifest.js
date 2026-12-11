// What phones read when someone chooses "Add to Home Screen" or "Install app".
export default function manifest() {
  return {
    id: '/',
    name: 'Pitt Accounting Class',
    short_name: 'Class',
    description: 'In-class questions, quizzes, and attendance.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#e9eef8',
    theme_color: '#003594',
    categories: ['education'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
