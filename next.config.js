/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Produces a small self-contained server for the Docker image.
  output: 'standalone',
  // Compression buffers live-update streams; Cloudflare compresses at its edge anyway.
  compress: false,
  // Loaded from node_modules at runtime instead of being bundled.
  serverExternalPackages: ['nodemailer'],
}

module.exports = nextConfig
