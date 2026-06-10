# P2P Web Share — Direct Browser-to-Browser File Transfer

A lightweight, decentralized, and high-fidelity peer-to-peer (P2P) file sharing web application. Using WebRTC data channels, users can transfer files directly from one browser to another without uploading them to any intermediate server. A Node.js signaling server facilitates the initial handshake, but never reads, processes, or stores file data.

---

## ⚡ Key Features

- **Direct P2P Streaming**: Bypasses cloud storage, transfer files directly between browser instances.
- **Vibrant Glassmorphic UI**: High-fidelity dark mode dashboard with glowing components, smooth hover state indicators, and progress status tracking.
- **Adaptive Chunked Transfer**: Splits files into 16KB chunks with native `bufferedAmount` backpressure handling to prevent browser memory leaks.
- **SHA-256 Integrity Verification**: Automatically hashes the file client-side before sending and verifies it on reassembly to ensure zero data corruption.
- **Graceful Disconnects**: Seamless connection drop detection with toast notifications and reset actions.
- **Automatic Downloads**: Triggers file download instantly once the file signature matches.

---

## 🏗️ Architecture Diagram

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
│   ├── index.html           # Main HTML with SEO meta tags & Google fonts
│   └── src/
│       ├── main.jsx         # App entrypoint (sets up window polyfills)
│       ├── App.jsx          # Main React component (coordinating signaling & WebRTC)
│       └── index.css        # Premium glassmorphism design system CSS
└── README.md
```

---

## 🚀 Getting Started

### Prerequisites
Make sure you have Node.js (v18+) and npm installed on your machine.

---

### Step 1: Run the Signaling Server
1. Navigate to the `backend` folder:
   ```bash
   cd backend
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start the server:
   ```bash
   npm start
   ```
   The signaling server will start on **`http://localhost:4000`**.

---

### Step 2: Run the Frontend Application
1. Navigate to the `frontend` folder:
   ```bash
   cd ../frontend
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start the development server:
   ```bash
   npm run dev
   ```
   Open **`http://localhost:5173`** in your browser.

---

## 🧪 Verification & Usage Guide

1. **Start Sharing**:
   - Open **`http://localhost:5173`** in Browser Window 1 (Sender).
   - Drag and drop a file (up to 50MB) or browse to select one.
   - A unique Room ID and share link will generate (e.g. `http://localhost:5173/#abcd`).
   - Copy the share link or Room ID.

2. **Receive File**:
   - Open the copied sharing URL in Browser Window 2 (Receiver) or enter the room code manually on the home screen.
   - The signaling server will connect both browsers.
   - The WebRTC handshake completes automatically, changing the status badge to **Connected (P2P)**.
   - The file will stream in real-time, showing progress percentage, speed (MB/s), and ETA.
   - When the transfer completes, the receiver calculates the SHA-256 hash of the reassembled chunks, compares it to the sender's signature, and triggers the file download automatically.

3. **Graceful Disconnect**:
   - If you close one tab or click "Reset & Start Over", the other browser receives a toast notification informing them of the connection drop, returning the state back to idle safely.
