const { io } = require('socket.io-client');

const SIGNALING_URL = 'http://localhost:4000';
const ROOM_ID = 'test-e2e-room-' + Math.random().toString(36).substring(2, 9);

console.log(`==== Starting Signaling End-to-End Test ====`);
console.log(`Connecting to: ${SIGNALING_URL}`);
console.log(`Room ID: ${ROOM_ID}`);

const clientA = io(SIGNALING_URL);
let clientB = null;

let clientASocketId = null;
let clientBSocketId = null;

clientA.on('connect', () => {
  console.log(`[Client A] Connected with ID: ${clientA.id}`);
  clientASocketId = clientA.id;
  
  // Step 1: Client A joins room
  console.log(`[Step 1] Client A joining room...`);
  clientA.emit('join-room', ROOM_ID);
  
  // Wait 500ms then connect Client B
  setTimeout(() => {
    console.log(`[Step 2] Connecting Client B...`);
    clientB = io(SIGNALING_URL);
    setupClientB();
  }, 500);
});

function setupClientB() {
  clientB.on('connect', () => {
    console.log(`[Client B] Connected with ID: ${clientB.id}`);
    clientBSocketId = clientB.id;
    
    // Step 3: Client B joins room
    console.log(`[Step 3] Client B joining room...`);
    clientB.emit('join-room', ROOM_ID);
  });

  // Client B listens for peer joined
  clientB.on('peer-joined', ({ peerId, initiator }) => {
    console.log(`[Client B] Event: peer-joined. Peer ID: ${peerId}, Initiator: ${initiator}`);
    
    // Validate assertions
    if (peerId !== clientASocketId) {
      console.error(`FAIL: Client B joined but peerId does not match Client A's ID`);
      process.exit(1);
    }
    if (initiator !== false) {
      console.error(`FAIL: Client B (the second joiner) should not be the initiator`);
      process.exit(1);
    }
    console.log(`[Client B] Assertion passed: Correctly identified Client A as peer and initiator=false`);
  });

  // Client B listens for signal relay
  clientB.on('signal', ({ from, signal }) => {
    console.log(`[Client B] Received signal from: ${from}. Payload: ${JSON.stringify(signal)}`);
    if (from !== clientASocketId) {
      console.error(`FAIL: Signal sender ID does not match Client A`);
      process.exit(1);
    }
    if (signal.body !== 'hello-world') {
      console.error(`FAIL: Signal payload does not match`);
      process.exit(1);
    }
    console.log(`[Client B] Assertion passed: Signal payload relayed correctly!`);
    
    // Step 5: Client B disconnects to test graceful disconnect
    console.log(`[Step 5] Disconnecting Client B to test clean disconnect notification on Client A...`);
    clientB.disconnect();
  });
}

// Client A listens for peer joined
clientA.on('peer-joined', ({ peerId, initiator }) => {
  console.log(`[Client A] Event: peer-joined. Peer ID: ${peerId}, Initiator: ${initiator}`);
  
  // Validate assertions
  if (peerId !== clientBSocketId) {
    if (clientB && clientB.id && peerId !== clientB.id) {
      console.error(`FAIL: Client A peerId does not match Client B`);
      process.exit(1);
    }
  }
  if (initiator !== true) {
    console.error(`FAIL: Client A (the first joiner) should be the initiator`);
    process.exit(1);
  }
  console.log(`[Client A] Assertion passed: Correctly identified Client B as peer and initiator=true`);
  
  // Step 4: Client A sends a test signal to Client B
  setTimeout(() => {
    console.log(`[Step 4] Client A sending test signal to Client B...`);
    clientA.emit('signal', {
      to: peerId,
      signal: { body: 'hello-world' }
    });
  }, 500);
});

// Client A listens for peer disconnected
clientA.on('peer-disconnected', ({ peerId }) => {
  console.log(`[Client A] Event: peer-disconnected. Peer ID: ${peerId}`);
  if (peerId !== clientBSocketId) {
    console.error(`FAIL: Disconnected peer ID does not match Client B`);
    process.exit(1);
  }
  console.log(`[Client A] Assertion passed: Disconnection reported correctly!`);
  
  console.log(`\n🎉 SUCCESS: All signaling E2E assertions passed successfully!`);
  cleanupAndExit(0);
});

function cleanupAndExit(code) {
  if (clientA) clientA.disconnect();
  if (clientB) clientB.disconnect();
  process.exit(code);
}

// Global timeout to prevent test hanging
setTimeout(() => {
  console.error('TIMEOUT: Signaling test timed out after 5 seconds');
  cleanupAndExit(1);
}, 5000);
