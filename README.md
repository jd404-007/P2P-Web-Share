# P2P Web Share — Direct Browser-to-Browser File Transfer
 
A lightweight, decentralized peer-to-peer file sharing web app. Files stream directly from one browser to another via WebRTC data channels — no cloud storage, no intermediate server ever touches your data.
 
---
 
## 🌐 Live Deployment
 
| Service | URL |
|---|---|
| **Frontend** (Vercel) | **https://p2-p-web-share-frontend.vercel.app/** |
| **Signaling Server** (Render) | **https://p2p-web-share-iiu8.onrender.com** |
 
---
 
## ⚡ Key Features
 
- **Direct P2P Streaming** — Files bypass cloud storage entirely, transferring directly between browser instances via WebRTC data channels.
- **SHA-256 Integrity Verification** — File is hashed client-side before sending and verified on reassembly. A mismatch triggers a corruption alert instead of a silent bad download.
- **Adaptive Chunked Transfer** — Files split into 16KB chunks with native `bufferedAmount` backpressure handling to prevent browser memory leaks on large transfers.
- **Graceful Disconnects** — Connection drops are detected and surfaced as toast notifications with a clean reset action on both ends.
- **Auto Download** — Once the checksum matches, the file downloads automatically with no extra clicks needed.
- **Glassmorphic UI** — Dark mode dashboard with glowing components, smooth hover states, and live speed/ETA progress tracking.
---
 
## 🏗️ How It Works
 
```mermaid
sequenceDiagram
    participant Sender as Sender Browser
    participant Signal as Node.js Signaling Server
    participant Receiver as Receiver Browser
 
    Sender->>Signal: Create Room (roomId)
    Receiver->>Signal: Join Room (roomId)
    Signal->>Sender: Peer Joined (Receiver socket ID)
    Sender->>Signal: Send WebRTC SDP Offer
    Signal->>Receiver: Relay SDP Offer
    Receiver->>Signal: Send WebRTC SDP Answer
    Signal->>Sender: Relay SDP Answer
    Note over Sender,Receiver: Direct WebRTC Data Channel Connected
    Sender->>Receiver: Send JSON Header (Filename, Size, SHA-256 Checksum)
    loop File Transmission (16KB Chunks)
        Sender->>Sender: Check rawChannel.bufferedAmount
        Sender->>Receiver: Stream binary ArrayBuffer chunk
        Receiver->>Receiver: Track progress & calculate speed/ETA
    end
    Sender->>Receiver: Send JSON EOF Message
    Receiver->>Receiver: Reassemble chunks & verify SHA-256 Checksum
    alt Checksum Matches
        Receiver->>Receiver: Trigger auto-download
    else Checksum Mismatch
        Receiver->>Receiver: Alert user of file corruption
    end
```
 
---
 
## 📂 Project Structure
 
```
mars_project/
├── backend/
│   ├── package.json
│   └── server.js            # Node.js + Socket.io signaling server
├── frontend/
│   ├── package.json
│   ├── vite.config.js       # Vite configuration with Node polyfill aliases
│   ├── index.html
│   └── src/
│       ├── main.jsx         # App entrypoint (sets up window polyfills)
│       ├── App.jsx          # Main React component (signaling & WebRTC)
│       └── index.css        # Glassmorphism design system CSS
└── README.md
```
 
---
 
## 🚀 Local Setup
 
### Prerequisites
Node.js v18+ and npm.
 
### Step 1 — Run the signaling server
```bash
cd backend
npm install
npm start
# Server starts at http://localhost:4000
```
 
### Step 2 — Run the frontend
```bash
cd ../frontend
npm install
npm run dev
# App starts at http://localhost:5173
```
 
---
 
## 🧪 Usage Guide
 
1. **Start sharing** — Open the app and drag & drop a file (up to 50MB) or browse to select one. A unique room ID and shareable link generate automatically.
2. **Share the link** — Send the room link or ID to the receiver. They open it in their browser; the signaling server connects both peers and the WebRTC handshake completes, flipping the status badge to **Connected (P2P)**.
3. **Transfer in real time** — Progress percentage, speed (MB/s), and ETA update live as chunks stream across. On completion, the receiver's SHA-256 hash is compared to the sender's signature — match triggers auto-download, mismatch alerts the user.
4. **Disconnect handling** — Closing a tab or clicking "Reset & Start Over" sends a notification to the other peer, returning both sides to idle safely.
---
 
## 🛠️ Tech Stack
 
**Frontend** — React, Vite, WebRTC, Socket.io client, Web Crypto API
 
**Backend** — Node.js, Express, Socket.io
 