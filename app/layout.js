import './globals.css'
import { Bricolage_Grotesque, IBM_Plex_Sans, IBM_Plex_Serif, IBM_Plex_Mono, Montserrat, Nunito_Sans } from 'next/font/google'
import RegisterSW from '@/components/RegisterSW'
import ThemeSync from '@/components/ThemeSync'
import { THEME_BOOT_SCRIPT } from '@/lib/theme'

const sans = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
})
const serif = IBM_Plex_Serif({
  subsets: ['latin'],
  weight: ['600'],
  variable: '--font-serif',
  display: 'swap',
})
// the typefaces of the other looks: a heavy geometric one for "Hoot" and a friendly rounded one for "All around"
const hootFont = Montserrat({ subsets: ['latin'], variable: '--font-hoot', display: 'swap' })
const aroundFont = Nunito_Sans({ subsets: ['latin'], variable: '--font-around', display: 'swap' })

// the big, characterful headline face
const display = Bricolage_Grotesque({
  subsets: ['latin'],
  variable: '--font-display',
  display: 'swap',
})
const mono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
  display: 'swap',
})

export const metadata = {
  title: 'Pitt Accounting Class',
  description: 'In-class questions and attendance',
  applicationName: 'Pitt Accounting Class',
  // lets iPhones run it full screen from the home screen, under this short name
  appleWebApp: { capable: true, title: 'Class', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
}

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'light dark',
  // the browser bar takes on the app's color, in both light and dark mode
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f6f2' },
    { media: '(prefers-color-scheme: dark)', color: '#070c1a' },
  ],
}

export default function RootLayout({ children }) {
  return (
    <html
      lang="en"
      data-theme="light"
      data-accent="royal"
      suppressHydrationWarning
      className={`${hootFont.variable} ${aroundFont.variable} ${display.variable} ${sans.variable} ${serif.variable} ${mono.variable}`}
    >
      <head>
        {/* Sets light/dark and the accent color before the page paints, so there's no flash. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        <ThemeSync />
        <RegisterSW />
        {children}
      </body>
    </html>
  )
}
