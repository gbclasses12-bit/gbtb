# GB STUDY (`gbstudypw`)

Full-stack online learning platform built with **React 19**, **TypeScript**, **Tailwind CSS v4**, **Vite**, and **Express**.

## Features

- Student phone & OTP authentication flow with session persistence
- Batch catalog & enrolled batches view with subject/folder/chapter navigation
- Live class schedule & real-time active stream playback (HLS.js + Shaka Player)
- Built-in PDF notes viewer (PDF.js) attached directly per lecture
- Interactive batch test series & analytics
- Encrypted client-server API transport and asset integrity verification

## Project Structure

```text
gbstudypw/
├── server.ts                 # Express API server, proxy layer & Vite/static host
├── src/
│   ├── App.tsx               # Root application layout, routing & auth state
│   ├── components/           # Modular UI, modals, video/PDF viewers & test engine
│   └── lib/                  # E2EE transport, security shield & syllabus tree parser
├── catalog_cache/            # Pre-indexed batch catalog and folder hierarchy cache
├── public/                   # Brand icons, thumbnails and static assets
├── scripts/                  # Production build & packaging scripts
├── index.html                # Entry document & runtime player scripts
├── vite.config.ts            # Vite + Tailwind v4 build config
└── tsconfig.json             # TypeScript compiler configuration
```

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env

# 3. Start development server (Express + Vite on http://localhost:3000)
npm run dev
```

## Production Build

```bash
npm run lint
npm run build
NODE_ENV=production npm start
```
