const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());

// Health check endpoint
app.get('/health', (req, res) => {
  res.send({ status: 'ok', message: 'Signaling server is active.' });
});

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: '*', // Allow all origins for dev simplicity
    methods: ['GET', 'POST']
  }
});

const PORT = process.env.PORT || 4000;

// Track room participants: roomId -> Set of socketIds
const rooms = new Map();

io.on('connection', (socket) => {
  console.log(`[Socket Connected] ID: ${socket.id}`);

  socket.on('join-room', (roomId) => {
    console.log(`[Join Room Request] Socket: ${socket.id}, Room: ${roomId}`);
    
    // Initialize room set if not present
    if (!rooms.has(roomId)) {
      rooms.set(roomId, new Set());
    }

    const roomMembers = rooms.get(roomId);

    // Limit room size to 2 peers for 1-to-1 transfer
    if (roomMembers.size >= 2) {
      console.log(`[Room Full] Room: ${roomId} is full. Rejecting: ${socket.id}`);
      socket.emit('room-full', { roomId });
      return;
    }

    // Join the socket room
    socket.join(roomId);
    roomMembers.add(socket.id);

    // Track the room ID on the socket object for easier disconnect cleanups
    socket.roomId = roomId;

    console.log(`[Joined Room] Socket: ${socket.id} joined Room: ${roomId}. Total members: ${roomMembers.size}`);

    // If there is another peer already in the room, notify them to initiate connection
    if (roomMembers.size === 2) {
      // Find the other peer ID
      const otherPeerId = Array.from(roomMembers).find(id => id !== socket.id);
      if (otherPeerId) {
        console.log(`[Initiating Handshake] Telling Peer ${otherPeerId} that Peer ${socket.id} joined`);
        
        // Notify both peers of their respective roles/IDs
        // The sender (first joined) can initiate the connection offer, or simple-peer handles it.
        // In simple-peer, one needs to be the initiator (true) and one the non-initiator (false).
        // Let's declare the first person in the room as initiator = true, and the newcomer as initiator = false.
        io.to(otherPeerId).emit('peer-joined', {
          peerId: socket.id,
          initiator: true // First peer is the initiator
        });

        socket.emit('peer-joined', {
          peerId: otherPeerId,
          initiator: false // Second peer is not the initiator
        });
      }
    }
  });

  // Relay SDP signals (offers, answers, ice candidates)
  socket.on('signal', ({ to, signal }) => {
    console.log(`[Signal Relay] From: ${socket.id} -> To: ${to} (Type: ${signal.type || 'candidate'})`);
    io.to(to).emit('signal', {
      from: socket.id,
      signal
    });
  });

  // Handle peer disconnection
  socket.on('disconnect', () => {
    console.log(`[Socket Disconnected] ID: ${socket.id}`);
    
    const roomId = socket.roomId;
    if (roomId && rooms.has(roomId)) {
      const roomMembers = rooms.get(roomId);
      roomMembers.delete(socket.id);
      
      console.log(`[Clean Room] Removed ${socket.id} from Room: ${roomId}. Members left: ${roomMembers.size}`);

      // Notify remaining peer in the room
      if (roomMembers.size > 0) {
        const remainingPeerId = Array.from(roomMembers)[0];
        console.log(`[Notify Disconnect] Informing Peer ${remainingPeerId} that Peer ${socket.id} disconnected`);
        io.to(remainingPeerId).emit('peer-disconnected', { peerId: socket.id });
      } else {
        // Clean up empty room
        rooms.delete(roomId);
        console.log(`[Room Deleted] Room: ${roomId} is now empty and has been removed`);
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`==== Signaling Server Running on Port ${PORT} ====`);
});
