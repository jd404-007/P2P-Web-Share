import React, { useState, useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import SimplePeer from 'simple-peer';
const Peer = SimplePeer.default || SimplePeer;
import { 
  Share2, Upload, File, Copy, CheckCircle2, 
  AlertTriangle, ArrowRightLeft, Wifi, Zap, 
  Clock, HardDrive, RefreshCw, X, Loader2
} from 'lucide-react';

// =========================================================================
// CONFIGURATION: Set your deployed backend signaling server URL here.
// Example: 'https://p2p-signaling.onrender.com'
// Alternatively, set the VITE_BACKEND_URL environment variable during build/deploy.
// If left blank (''), it will dynamically resolve to port 4000 on the current host.
// =========================================================================
const DEPLOYED_BACKEND_URL = import.meta.env.VITE_BACKEND_URL || '';

const CHUNK_SIZE = 16384; // 16 KB
const BUFFER_THRESHOLD = 65536; // 64 KB

export default function App() {
  // Application State
  const [role, setRole] = useState(null); // 'sender' | 'receiver'
  const [roomId, setRoomId] = useState('');
  const [connectionStatus, setConnectionStatus] = useState('idle'); // 'idle' | 'connecting' | 'connected' | 'disconnected' | 'full'
  
  // File State
  const [file, setFile] = useState(null);
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [fileType, setFileType] = useState('');
  
  // Transfer Progress State
  const [transferStatus, setTransferStatus] = useState('idle'); // 'idle' | 'hashing' | 'sending' | 'receiving' | 'completed' | 'error' | 'aborted'
  const [transferProgress, setTransferProgress] = useState(0);
  const [transferSpeed, setTransferSpeed] = useState(0); // MB/s
  const [transferEta, setTransferEta] = useState(null); // seconds
  
  // SHA-256 Hashing Verification
  const [sha256Hash, setSha256Hash] = useState('');
  const [expectedHash, setExpectedHash] = useState('');
  const [verificationStatus, setVerificationStatus] = useState('pending'); // 'pending' | 'success' | 'failed'
  
  // Zero-Knowledge Encryption State
  const [encryptionKey, setEncryptionKey] = useState(null);
  
  // UI Toasts
  const [toasts, setToasts] = useState([]);
  
  // Drag and Drop state
  const [dragActive, setDragActive] = useState(false);

  // Copy success indicator
  const [copySuccess, setCopySuccess] = useState(false);

  // Refs for tracking mutable data across socket / peer callbacks
  const socketRef = useRef(null);
  const peerRef = useRef(null);
  const receivedChunksRef = useRef([]);
  const receivedBytesRef = useRef(0);
  
  const roleRef = useRef(null);
  const fileRef = useRef(null);
  const fileNameRef = useRef('');
  const fileSizeRef = useRef(0);
  const fileTypeRef = useRef('');
  const expectedHashRef = useRef('');
  const encryptionKeyRef = useRef(null);
  
  const transferSpeedRef = useRef({
    startTime: 0,
    lastTime: 0,
    lastOffset: 0
  });

  // Keep refs in sync with state
  useEffect(() => {
    roleRef.current = role;
  }, [role]);

  useEffect(() => {
    fileRef.current = file;
  }, [file]);

  useEffect(() => {
    fileNameRef.current = fileName;
  }, [fileName]);

  useEffect(() => {
    fileSizeRef.current = fileSize;
  }, [fileSize]);

  useEffect(() => {
    fileTypeRef.current = fileType;
  }, [fileType]);

  useEffect(() => {
    expectedHashRef.current = expectedHash;
  }, [expectedHash]);

  useEffect(() => {
    encryptionKeyRef.current = encryptionKey;
  }, [encryptionKey]);

  // Toast helper
  const addToast = (type, message) => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts(prev => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 5000);
  };

  // Import base64 key back to CryptoKey object for decryption
  const importSymmetricKey = async (base64KeyStr) => {
    const binaryStr = atob(base64KeyStr);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
    return await window.crypto.subtle.importKey(
      'raw',
      bytes.buffer,
      'AES-GCM',
      true,
      ['encrypt', 'decrypt']
    );
  };

  // Helper to encrypt a payload using AES-GCM
  const encryptPayload = async (dataBuffer, key) => {
    if (!key) return dataBuffer; // Fallback to unencrypted if no key exists
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv },
      key,
      dataBuffer
    );
    const packet = new Uint8Array(iv.length + ciphertext.byteLength);
    packet.set(iv, 0);
    packet.set(new Uint8Array(ciphertext), iv.length);
    return packet;
  };

  // Helper to decrypt a payload using AES-GCM
  const decryptPayload = async (encryptedBytes, key) => {
    if (!key) return encryptedBytes; // Fallback to unencrypted if no key exists
    const iv = encryptedBytes.subarray(0, 12);
    const ciphertext = encryptedBytes.subarray(12);
    return await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv },
      key,
      ciphertext
    );
  };

  // Generate SHA-256 of file using Web Crypto API (with FNV-1a fallback for insecure HTTP contexts)
  const calculateSHA256 = async (arrayBuffer) => {
    if (window.crypto && window.crypto.subtle) {
      try {
        const hashBuffer = await window.crypto.subtle.digest('SHA-256', arrayBuffer);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
      } catch (e) {
        console.warn('Subtle crypto digest failed, falling back:', e);
      }
    }
    
    // Fast rolling 32-bit FNV-1a hash fallback for insecure HTTP contexts (like 192.168.x.x local network)
    const view = new DataView(arrayBuffer);
    let hash = 0x811c9dc5;
    for (let i = 0; i < arrayBuffer.byteLength; i++) {
      hash ^= view.getUint8(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return 'insecure-checksum-' + (hash >>> 0).toString(16);
  };

  // Setup / Check URL hash for joining
  useEffect(() => {
    const hashValue = window.location.hash.slice(1);
    if (hashValue) {
      // Hash format: roomId:base64Key or just roomId
      const parts = hashValue.split(':');
      const targetRoomId = parts[0];
      const base64Key = parts[1];

      setRole('receiver');
      setRoomId(targetRoomId);
      setConnectionStatus('connecting');

      if (base64Key) {
        importSymmetricKey(base64Key).then(key => {
          setEncryptionKey(key);
          addToast('success', 'Zero-Knowledge decryption key loaded successfully!');
        }).catch(err => {
          console.error('Failed to import decryption key:', err);
          addToast('error', 'Failed to load decryption key.');
        });
      }

      initSignaling(targetRoomId, 'receiver');
    }
    
    // Listen for hash changes (e.g. someone manual inputs hash or goes home)
    const handleHashChange = () => {
      const newHash = window.location.hash.slice(1);
      if (newHash && connectionStatus === 'idle' && roleRef.current === null) {
        window.location.reload();
      }
    };
    
    window.addEventListener('hashchange', handleHashChange);
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      cleanupConnection();
    };
  }, []);

  // Initialize Socket.io signaling connection
  const initSignaling = (roomCode, userRole) => {
    cleanupConnection();
    
    // Use DEPLOYED_BACKEND_URL if provided, else fallback to host-derived URL
    const signalingUrl = DEPLOYED_BACKEND_URL || 
      (window.location.hostname === 'localhost' 
        ? 'http://localhost:4000' 
        : `${window.location.protocol}//${window.location.hostname}:4000`);
      
    console.log(`Connecting to signaling server at: ${signalingUrl}`);
    const socket = io(signalingUrl);
    socketRef.current = socket;

    socket.on('connect', () => {
      console.log('Connected to signaling server');
      socket.emit('join-room', roomCode);
    });

    socket.on('room-full', () => {
      setConnectionStatus('full');
      addToast('error', 'The file transfer room is full (max 2 users).');
    });

    socket.on('peer-joined', ({ peerId, initiator }) => {
      console.log(`Peer joined. ID: ${peerId}, Initiator: ${initiator}`);
      addToast('info', 'Peer joined the room. Connecting direct link...');
      setupPeer(peerId, initiator);
    });

    socket.on('signal', ({ from, signal }) => {
      if (peerRef.current) {
        peerRef.current.signal(signal);
      }
    });

    socket.on('peer-disconnected', () => {
      console.log('Peer disconnected');
      addToast('error', 'Connection lost: Peer left the room.');
      setConnectionStatus('disconnected');
      setTransferStatus('aborted');
      if (peerRef.current) {
        peerRef.current.destroy();
        peerRef.current = null;
      }
    });

    socket.on('connect_error', () => {
      setConnectionStatus('error');
      addToast('error', 'Signaling server unreachable. Is it running?');
    });
  };

  // Cleanup all connection resources
  const cleanupConnection = () => {
    if (peerRef.current) {
      peerRef.current.destroy();
      peerRef.current = null;
    }
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }
  };

  // Setup WebRTC Peer
  const setupPeer = (targetPeerId, isInitiator) => {
    setConnectionStatus('connecting');

    try {
      const p = new Peer({
        initiator: isInitiator,
        trickle: false, // Disabling trickle ICE for simplified single-exchange signaling
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun2.l.google.com:19302' }
          ]
        }
      });

      peerRef.current = p;

      p.on('signal', (data) => {
        if (socketRef.current) {
          socketRef.current.emit('signal', { to: targetPeerId, signal: data });
        }
      });

      p.on('connect', () => {
        console.log('WebRTC connection established directly!');
        setConnectionStatus('connected');
        addToast('success', 'WebRTC direct connection established!');
        
        // If sender, trigger chunked transfer
        if (roleRef.current === 'sender' || fileRef.current) {
          startChunkedTransfer(p);
        }
      });

      p.on('data', (data) => {
        handleReceivedData(data);
      });

      p.on('close', () => {
        console.log('Peer closed');
        setConnectionStatus('disconnected');
        setTransferStatus('aborted');
      });

      p.on('error', (err) => {
        console.error('Peer error:', err);
        setConnectionStatus('error');
        setTransferStatus('error');
        addToast('error', `Connection error: ${err.message}`);
      });
    } catch (e) {
      console.error('Failed to create Simple-Peer:', e);
      setConnectionStatus('error');
      addToast('error', `Initialization failed: ${e.message}`);
    }
  };

  // Start sending file chunks (Sender)
  const startChunkedTransfer = async (activePeer) => {
    const activeFile = fileRef.current;
    if (!activeFile) return;

    setTransferStatus('hashing');
    addToast('info', 'Hashing file with SHA-256 for integrity verification...');

    // 1. Read file and compute hash
    const fileReader = new FileReader();
    fileReader.onload = async (e) => {
      const fileBuffer = e.target.result;
      
      try {
        const hash = await calculateSHA256(fileBuffer);
        setSha256Hash(hash);
        console.log(`Generated SHA-256: ${hash}`);

        // 2. Send metadata header (Type 0 = Control Message, Encrypted)
        const header = {
          type: 'header',
          name: activeFile.name,
          size: activeFile.size,
          mimeType: activeFile.type,
          hash: hash
        };
        const headerBytes = new TextEncoder().encode(JSON.stringify(header));
        const encryptedHeader = await encryptPayload(headerBytes, encryptionKeyRef.current);
        const headerPacket = new Uint8Array(encryptedHeader.length + 1);
        headerPacket[0] = 0; // Control prefix
        headerPacket.set(encryptedHeader, 1);
        activePeer.send(headerPacket);

        setTransferStatus('sending');
        addToast('info', 'Sending metadata. Commencing direct encrypted chunk transfer...');

        // Reset speed tracking
        transferSpeedRef.current = {
          startTime: Date.now(),
          lastTime: Date.now(),
          lastOffset: 0
        };

        // 3. Begin slicing and sending (with bufferedAmount low logic)
        let offset = 0;
        const totalBytes = activeFile.size;
        const rawChannel = activePeer._channel;
        
        if (!rawChannel) {
          throw new Error('Raw RTCDataChannel not ready');
        }

        // Set low threshold to handle backpressure
        rawChannel.bufferedAmountLowThreshold = BUFFER_THRESHOLD;

        const sendNextChunks = () => {
          while (offset < totalBytes) {
            // Check if RTCDataChannel buffer is full
            if (rawChannel.bufferedAmount > BUFFER_THRESHOLD) {
              // Pause writing, wait for event
              rawChannel.onbufferedamountlow = () => {
                rawChannel.onbufferedamountlow = null;
                sendNextChunks();
              };
              return;
            }

            // Slice & read next block
            const slice = activeFile.slice(offset, offset + CHUNK_SIZE);
            const chunkReader = new FileReader();
            
            chunkReader.onload = async (event) => {
              const chunkBuffer = event.target.result;
              try {
                // Encrypt chunk bytes (Type 1 = File Chunk)
                const encryptedChunk = await encryptPayload(chunkBuffer, encryptionKeyRef.current);
                const chunkPacket = new Uint8Array(encryptedChunk.length + 1);
                chunkPacket[0] = 1; // Chunk prefix
                chunkPacket.set(encryptedChunk, 1);

                activePeer.send(chunkPacket);
                offset += chunkBuffer.byteLength;

                // Update Progress UI
                const progress = Math.min((offset / totalBytes) * 100, 100);
                setTransferProgress(progress);

                // Speed calculations
                const now = Date.now();
                const metrics = transferSpeedRef.current;
                const elapsed = now - metrics.lastTime;
                
                if (elapsed >= 500) {
                  const bytesSent = offset - metrics.lastOffset;
                  const speed = (bytesSent / (elapsed / 1000)) / (1024 * 1024); // MB/s
                  setTransferSpeed(speed);
                  
                  const remainingBytes = totalBytes - offset;
                  const speedBytesPerSec = bytesSent / (elapsed / 1000);
                  const eta = speedBytesPerSec > 0 ? remainingBytes / speedBytesPerSec : 0;
                  setTransferEta(eta);

                  transferSpeedRef.current.lastTime = now;
                  transferSpeedRef.current.lastOffset = offset;
                }

                if (offset >= totalBytes) {
                  // Done sending file, send EOF command (Type 0 = Control Message, Encrypted)
                  const eofMsg = { type: 'eof' };
                  const eofBytes = new TextEncoder().encode(JSON.stringify(eofMsg));
                  const encryptedEof = await encryptPayload(eofBytes, encryptionKeyRef.current);
                  const eofPacket = new Uint8Array(encryptedEof.length + 1);
                  eofPacket[0] = 0; // Control prefix
                  eofPacket.set(encryptedEof, 1);
                  activePeer.send(eofPacket);

                  setTransferStatus('completed');
                  addToast('success', 'File sent successfully!');
                } else {
                  // Chain next chunk
                  sendNextChunks();
                }
              } catch (sendErr) {
                console.error('Send error:', sendErr);
                setTransferStatus('error');
                addToast('error', `Transfer failed: ${sendErr.message}`);
              }
            };
            
            chunkReader.readAsArrayBuffer(slice);
            return; // Wait for chunkReader callback to execute
          }
        };

        sendNextChunks();
      } catch (hashErr) {
        console.error('Hash calculation/sending error:', hashErr);
        setTransferStatus('error');
        addToast('error', `Failed to initialize file: ${hashErr.message}`);
      }
    };

    fileReader.readAsArrayBuffer(activeFile);
  };

  // Handle incoming data channel messages (Receiver)
  const handleReceivedData = async (data) => {
    // Ensure we are working with Uint8Array / Buffer
    if (!(data instanceof Uint8Array) && !(data && data.buffer instanceof ArrayBuffer)) {
      console.error('Received non-binary data:', typeof data);
      return;
    }

    const type = data[0];
    const payload = data.subarray(1);

    if (type === 0) {
      // Control Message (JSON)
      try {
        const decryptedPayload = await decryptPayload(payload, encryptionKeyRef.current);
        const jsonString = new TextDecoder('utf-8').decode(decryptedPayload);
        const parsedMsg = JSON.parse(jsonString);
        
        if (parsedMsg.type === 'header') {
          // Initialize file metadata
          setFileName(parsedMsg.name);
          setFileSize(parsedMsg.size);
          setFileType(parsedMsg.mimeType);
          setExpectedHash(parsedMsg.hash);
          
          receivedChunksRef.current = [];
          receivedBytesRef.current = 0;
          setTransferProgress(0);
          setTransferStatus('receiving');
          setVerificationStatus('pending');
          
          transferSpeedRef.current = {
            startTime: Date.now(),
            lastTime: Date.now(),
            lastOffset: 0
          };
          
          addToast('info', `Transfer starting for: ${parsedMsg.name}`);
        } 
        else if (parsedMsg.type === 'eof') {
          setTransferStatus('hashing');
          setVerificationStatus('verifying');
          addToast('info', 'Reassembling file and calculating SHA-256...');

          // 1. Rebuild file Blob
          const reassembledBlob = new Blob(receivedChunksRef.current, { 
            type: fileTypeRef.current || 'application/octet-stream' 
          });

          // 2. Validate SHA-256 integrity
          const arrayBuffer = await reassembledBlob.arrayBuffer();
          const computedHash = await calculateSHA256(arrayBuffer);
          setSha256Hash(computedHash);

          console.log(`Expected hash: ${expectedHashRef.current}`);
          console.log(`Computed hash: ${computedHash}`);

          if (computedHash === expectedHashRef.current) {
            setVerificationStatus('success');
            setTransferStatus('completed');
            addToast('success', 'SHA-256 match! File integrity verified.');

            // 3. Auto-download file
            const downloadUrl = URL.createObjectURL(reassembledBlob);
            const downloadLink = document.createElement('a');
            downloadLink.href = downloadUrl;
            downloadLink.download = fileNameRef.current;
            document.body.appendChild(downloadLink);
            downloadLink.click();
            document.body.removeChild(downloadLink);
            
            // Release memory URL
            setTimeout(() => URL.revokeObjectURL(downloadUrl), 5000);
          } else {
            setVerificationStatus('failed');
            setTransferStatus('error');
            addToast('error', 'Integrity Alert: SHA-256 hash mismatch! File is corrupted.');
          }
        }
      } catch (err) {
        console.error('Error handling parsed control message:', err);
      }
    } 
    else if (type === 1) {
      // File Chunk
      try {
        const decryptedPayload = await decryptPayload(payload, encryptionKeyRef.current);
        receivedChunksRef.current.push(decryptedPayload.slice ? decryptedPayload.slice() : decryptedPayload);
        receivedBytesRef.current += decryptedPayload.byteLength;

        const totalBytes = fileSizeRef.current;
        const offset = receivedBytesRef.current;
        
        const progress = totalBytes > 0 ? Math.min((offset / totalBytes) * 100, 100) : 0;
        setTransferProgress(progress);

        // Speed calculations
        const now = Date.now();
        const metrics = transferSpeedRef.current;
        const elapsed = now - metrics.lastTime;

        if (elapsed >= 500) {
          const bytesRecv = offset - metrics.lastOffset;
          const speed = (bytesRecv / (elapsed / 1000)) / (1024 * 1024); // MB/s
          setTransferSpeed(speed);
          
          const remainingBytes = totalBytes - offset;
          const speedBytesPerSec = bytesRecv / (elapsed / 1000);
          const eta = speedBytesPerSec > 0 ? remainingBytes / speedBytesPerSec : 0;
          setTransferEta(eta);

          transferSpeedRef.current.lastTime = now;
          transferSpeedRef.current.lastOffset = offset;
        }
      } catch (decErr) {
        console.error('Failed to decrypt chunk:', decErr);
        setTransferStatus('error');
        addToast('error', 'Failed to decrypt file chunk. Invalid key.');
      }
    }
  };

  // Drag & drop handlers
  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      selectFile(e.dataTransfer.files[0]);
    }
  };

  const selectFile = async (selectedFile) => {
    if (selectedFile.size > 50 * 1024 * 1024) {
      addToast('error', 'Basic version limit is 50MB. Please choose a smaller file.');
      return;
    }
    
    // Update refs immediately to avoid state races
    fileRef.current = selectedFile;
    roleRef.current = 'sender';
    
    setFile(selectedFile);
    setFileName(selectedFile.name);
    setFileSize(selectedFile.size);
    setFileType(selectedFile.type);
    
    // Generate Room Link & setup sharing
    const newRoomCode = Math.random().toString(36).substring(2, 10);
    setRoomId(newRoomCode);
    setRole('sender');

    // Generate ZK Symmetric Key for AES-GCM
    let base64KeyStr = '';
    if (window.crypto && window.crypto.subtle) {
      try {
        const key = await window.crypto.subtle.generateKey(
          { name: 'AES-GCM', length: 256 },
          true,
          ['encrypt', 'decrypt']
        );
        setEncryptionKey(key);
        
        const rawKey = await window.crypto.subtle.exportKey('raw', key);
        base64KeyStr = btoa(String.fromCharCode(...new Uint8Array(rawKey)));
      } catch (err) {
        console.error('Failed to generate key:', err);
      }
    }

    // Set URL hash to roomId:key if key exists
    window.location.hash = base64KeyStr ? `${newRoomCode}:${base64KeyStr}` : newRoomCode;
    
    setConnectionStatus('connecting');
    initSignaling(newRoomCode, 'sender');
    addToast('success', base64KeyStr 
      ? `File loaded. Room created with Zero-Knowledge encryption!`
      : `File loaded. Room created (unencrypted fallback).`
    );
  };

  // Form submit for entering code manually
  const joinManualRoom = (e) => {
    e.preventDefault();
    const cleanRoomCode = roomId.trim();
    if (!cleanRoomCode) {
      addToast('error', 'Please enter a valid room code.');
      return;
    }
    
    roleRef.current = 'receiver';
    setRole('receiver');

    // Parse manual code (supports code:key or just code)
    const parts = cleanRoomCode.split(':');
    const targetRoomId = parts[0];
    const base64Key = parts[1];

    setRoomId(targetRoomId);
    window.location.hash = cleanRoomCode;

    if (base64Key) {
      importSymmetricKey(base64Key).then(key => {
        setEncryptionKey(key);
        addToast('success', 'Zero-Knowledge decryption key loaded successfully!');
      }).catch(err => {
        console.error('Failed to import decryption key:', err);
        addToast('error', 'Insecure context or invalid decryption key.');
      });
    }

    setConnectionStatus('connecting');
    initSignaling(targetRoomId, 'receiver');
  };

  // Copy share URL to clipboard
  const copyShareUrl = () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}${window.location.hash}`;
    navigator.clipboard.writeText(shareUrl).then(() => {
      setCopySuccess(true);
      addToast('success', 'Share URL copied to clipboard!');
      setTimeout(() => setCopySuccess(false), 2000);
    }).catch(() => {
      addToast('error', 'Failed to auto-copy. Copy the URL manually.');
    });
  };

  // Reset back to idle home state
  const resetApp = () => {
    cleanupConnection();
    window.location.hash = '';
    setRole(null);
    setRoomId('');
    setConnectionStatus('idle');
    setFile(null);
    setFileName('');
    setFileSize(0);
    setFileType('');
    setTransferStatus('idle');
    setTransferProgress(0);
    setTransferSpeed(0);
    setTransferEta(null);
    setSha256Hash('');
    setExpectedHash('');
    setVerificationStatus('pending');
    setEncryptionKey(null);
    receivedChunksRef.current = [];
    receivedBytesRef.current = 0;
  };

  // Format Bytes utility
  const formatBytes = (bytes, decimals = 2) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
  };

  // Format Time utility
  const formatTime = (secs) => {
    if (secs === null || isNaN(secs)) return '--:--';
    if (secs === Infinity) return 'Calculating...';
    if (secs < 1) return 'Less than a sec';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m > 0 ? `${m}m ` : ''}${s}s`;
  };

  return (
    <div className="app-container">
      {/* Decorative Orbs */}
      <div className="grid-bg"></div>
      <div className="blur-orb orb-primary"></div>
      <div className="blur-orb orb-secondary"></div>

      <header>
        <h1 className="title-logo" id="main-title">
          <Share2 className="icon-pulse" /> P2P Web Share
        </h1>
        <p className="title-tagline">Secure, direct browser-to-browser file transfer via WebRTC</p>
      </header>

      <main className="glass-card" id="transfer-card">
        {/* Decorative elements */}
        <div className="circle-decorator" style={{ width: '150px', height: '150px', top: '-75px', right: '-75px' }}></div>
        <div className="circle-decorator" style={{ width: '100px', height: '100px', bottom: '-50px', left: '-50px' }}></div>

        {/* State 1: Idle (Selection & Joining) */}
        {role === null && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div 
              className={`dropzone ${dragActive ? 'drag-active' : ''}`}
              onDragEnter={handleDrag}
              onDragOver={handleDrag}
              onDragLeave={handleDrag}
              onDrop={handleDrop}
              onClick={() => document.getElementById('file-upload').click()}
              id="drag-drop-zone"
            >
              <div className="dropzone-icon">
                <Upload size={32} />
              </div>
              <h3 className="dropzone-title">Drag & drop your file here</h3>
              <p className="dropzone-subtitle">or click to browse your system (Max 50MB)</p>
              <input 
                type="file" 
                id="file-upload" 
                className="dropzone-file-input"
                onChange={(e) => e.target.files[0] && selectFile(e.target.files[0])}
              />
            </div>

            <form onSubmit={joinManualRoom} className="room-join-form" id="join-room-form">
              <h3 className="form-title">Have a room code?</h3>
              <div className="input-group">
                <input 
                  type="text" 
                  className="text-input" 
                  placeholder="Enter 8-character code (e.g. x8u2v9ka)"
                  value={roomId}
                  onChange={(e) => setRoomId(e.target.value)}
                  maxLength={15}
                  id="room-code-input"
                />
                <button type="submit" className="btn btn-secondary" style={{ width: 'auto' }} id="join-room-btn">
                  Join Room
                </button>
              </div>
            </form>
          </div>
        )}

        {/* State 2: Connecting (Signaling & Handshake) */}
        {role !== null && (connectionStatus === 'connecting' || connectionStatus === 'idle' || (role === 'receiver' && connectionStatus === 'connected' && transferStatus === 'idle')) && (
          <div style={{ textAlign: 'center', padding: '40px 0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '20px' }}>
            <Loader2 className="animate-spin" size={48} style={{ color: 'var(--color-primary)' }} />
            <div>
              <h3 className="dropzone-title" style={{ marginBottom: '8px' }}>
                {role === 'sender' 
                  ? 'Waiting for Peer to Join' 
                  : connectionStatus === 'connected' 
                    ? 'Connected!' 
                    : 'Connecting to Sender'}
              </h3>
              <p className="dropzone-subtitle">
                {role === 'sender' 
                  ? 'Send this URL to the receiver. They must open it to begin transfer.' 
                  : connectionStatus === 'connected'
                    ? 'Waiting for sender to select and hash the file...'
                    : 'Establishing secure handshake through signaling server...'}
              </p>
            </div>

            {role === 'sender' && (
              <div className="share-box" style={{ width: '100%' }}>
                <span className="share-label">Sharing Link</span>
                <div className="share-url-container">
                  <input 
                    type="text" 
                    className="share-url-input" 
                    readOnly 
                    value={`${window.location.origin}${window.location.pathname}${window.location.hash}`}
                    id="share-link-display"
                  />
                  <button onClick={copyShareUrl} className="btn-copy" title="Copy Link" id="copy-link-btn">
                    <Copy size={18} />
                  </button>
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  <span>Room Code: <strong>{roomId}</strong></span>
                </div>
              </div>
            )}

            <div className="file-details-container" style={{ width: '100%', maxWidth: '450px', justifyContent: 'center' }}>
              <File className="file-icon-wrapper" size={24} />
              <div className="file-info" style={{ textAlign: 'left' }}>
                <div className="file-name">{fileName}</div>
                <div className="file-meta">{fileSize ? formatBytes(fileSize) : 'Pending metadata...'}</div>
              </div>
            </div>

            <button onClick={resetApp} className="btn btn-secondary" style={{ maxWidth: '200px', marginTop: '16px' }} id="cancel-conn-btn">
              Cancel Connection
            </button>
          </div>
        )}

        {/* State 3: Active Transfer (Sending / Receiving / Complete) */}
        {role !== null && connectionStatus === 'connected' && (role === 'sender' || transferStatus !== 'idle') && (
          <div className="transfer-panel">
            <div className="transfer-header">
              <span className="peer-name">
                <ArrowRightLeft size={18} style={{ color: 'var(--color-primary)' }} />
                {role === 'sender' ? 'Sending File to Peer' : 'Receiving File from Peer'}
              </span>
              <span className="badge-connected">
                <Wifi size={14} /> Connected (P2P)
              </span>
            </div>

            <div className="file-details-container">
              <File className="file-icon-wrapper" size={32} />
              <div className="file-info">
                <div className="file-name">{fileName}</div>
                <div className="file-meta">{formatBytes(fileSize)} • {fileType || 'binary/octet-stream'}</div>
              </div>
            </div>

            {/* Progress Section */}
            <div className="progress-section">
              <div className="progress-labels">
                <span>
                  {transferStatus === 'sending' && 'Uploading...'}
                  {transferStatus === 'receiving' && 'Downloading...'}
                  {transferStatus === 'hashing' && 'Calculating SHA-256 Hash...'}
                  {transferStatus === 'completed' && 'Transfer Completed'}
                  {transferStatus === 'error' && 'Transfer Failed'}
                  {transferStatus === 'aborted' && 'Peer Disconnected'}
                </span>
                <span style={{ fontWeight: '600' }}>{Math.round(transferProgress)}%</span>
              </div>
              <div className="progress-bar-container">
                <div 
                  className="progress-bar-fill" 
                  style={{ 
                    width: `${transferProgress}%`,
                    background: transferStatus === 'error' || transferStatus === 'aborted' 
                      ? 'var(--color-danger)' 
                      : transferStatus === 'completed' 
                        ? 'var(--color-success)'
                        : undefined 
                  }}
                ></div>
              </div>
            </div>

            {/* Statistics */}
            {(transferStatus === 'sending' || transferStatus === 'receiving') && (
              <div className="stats-grid">
                <div className="stat-item">
                  <div className="stat-label"><Zap size={12} style={{ display: 'inline', marginRight: '4px', verticalAlign: 'middle' }} /> Speed</div>
                  <div className="stat-value">{transferSpeed.toFixed(2)} MB/s</div>
                </div>
                <div className="stat-item">
                  <div className="stat-label"><Clock size={12} style={{ display: 'inline', marginRight: '4px', verticalAlign: 'middle' }} /> Time Left</div>
                  <div className="stat-value">{formatTime(transferEta)}</div>
                </div>
                <div className="stat-item">
                  <div className="stat-label"><HardDrive size={12} style={{ display: 'inline', marginRight: '4px', verticalAlign: 'middle' }} /> Transferred</div>
                  <div className="stat-value">
                    {formatBytes(Math.min((transferProgress / 100) * fileSize, fileSize), 1)}
                  </div>
                </div>
              </div>
            )}

            {/* SHA-256 Hashing Verification status */}
            {(sha256Hash || expectedHash || transferStatus === 'completed') && (
              <div style={{ marginTop: '8px' }}>
                {verificationStatus === 'verifying' && (
                  <div className="verification-badge verifying">
                    <Loader2 className="animate-spin" size={16} />
                    <span>Verifying SHA-256 Hash integrity...</span>
                  </div>
                )}
                
                {verificationStatus === 'success' && (
                  <div className="verification-badge success">
                    <CheckCircle2 size={16} />
                    <span>Integrity Verified: SHA-256 Checksum Matches!</span>
                  </div>
                )}

                {verificationStatus === 'failed' && (
                  <div className="verification-badge" style={{ background: 'rgba(239, 68, 68, 0.08)', borderColor: 'rgba(239, 68, 68, 0.2)', color: '#fecaca' }}>
                    <AlertTriangle size={16} />
                    <span>Checksum Mismatch! File may be corrupted.</span>
                  </div>
                )}

                <div style={{ marginTop: '12px', background: 'rgba(0,0,0,0.15)', padding: '12px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)' }}>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>SHA-256 Checksum</div>
                  <div className="hash-string">{sha256Hash || 'Computing...'}</div>
                  {role === 'receiver' && expectedHash && (
                    <>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: '8px' }}>Expected Checksum (from sender)</div>
                      <div className="hash-string">{expectedHash}</div>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Error Actions */}
            {(transferStatus === 'error' || transferStatus === 'aborted') && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--color-danger)', fontSize: '0.9rem', justifyContent: 'center' }}>
                  <AlertTriangle size={16} />
                  <span>
                    {transferStatus === 'aborted' 
                      ? 'The transfer was aborted because your peer disconnected.' 
                      : 'An error occurred during transfer. Check console.'}
                  </span>
                </div>
              </div>
            )}

            {/* Reset/Finish Button */}
            <div style={{ display: 'flex', gap: '12px', marginTop: '16px' }}>
              {transferStatus === 'completed' ? (
                <button onClick={resetApp} className="btn" id="finish-btn">
                  Share Another File
                </button>
              ) : (
                <button onClick={resetApp} className="btn btn-secondary" id="disconnect-btn">
                  <RefreshCw size={16} /> Reset & Start Over
                </button>
              )}
            </div>
          </div>
        )}

        {/* State 4: Room Full Alert */}
        {connectionStatus === 'full' && (
          <div style={{ textAlign: 'center', padding: '32px 0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px' }}>
            <AlertTriangle size={48} style={{ color: 'var(--color-warning)' }} />
            <h3 className="dropzone-title">Room is Occupied</h3>
            <p className="dropzone-subtitle" style={{ maxWidth: '400px', margin: '0 auto' }}>
              The P2P room you are trying to join is currently full. P2P Web Share rooms support a maximum of 2 participants for direct 1-to-1 transfer.
            </p>
            <button onClick={resetApp} className="btn" style={{ maxWidth: '200px', marginTop: '16px' }} id="full-reset-btn">
              Go back home
            </button>
          </div>
        )}
      </main>

      {/* Floating Notifications */}
      <div className="toast-container">
        {toasts.map(toast => (
          <div key={toast.id} className={`toast ${toast.type}`} id={`toast-${toast.id}`}>
            {toast.type === 'success' && <CheckCircle2 style={{ color: 'var(--color-success)' }} />}
            {toast.type === 'error' && <AlertTriangle style={{ color: 'var(--color-danger)' }} />}
            {toast.type === 'info' && <Wifi style={{ color: 'var(--color-primary)' }} />}
            <div style={{ flexGrow: 1, fontSize: '0.85rem' }}>{toast.message}</div>
            <button 
              onClick={() => setToasts(prev => prev.filter(t => t.id !== toast.id))} 
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>

      <footer>
        <p>P2P Web Share • Zero Server Storage • End-to-End Cryptographic Validation</p>
      </footer>
    </div>
  );
}
