/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Produces a small self-contained server for the Docker image.
  output: 'standalone',
  // Compression buffers live-update streams; Cloudflare compresses at its edge anyway.
  compress: false,
  // Loaded from node_modules at runtime instead of being bundled.
  serverExternalPackages: ['nodemailer'],
  async headers() {
    return [
      {
        // A cached service worker would keep phones on an old version of the app.
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ]
  },
}

module.exports = nextConfig
