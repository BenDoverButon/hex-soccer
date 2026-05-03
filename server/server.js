const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: { origin: "*" }
});

const rooms = {};

function makeCode() {
  return Math.random().toString(36).substring(2, 6).toUpperCase();
}

function makeRoom(code) {
  return {
    code,
    players: {},       // socketId -> { id, name, team, x, y, vx, vy, angle, hasBall, energy, exhausted, sprinting }
    ball: { x: 480, y: 300, vx: 0, vy: 0 },
    score: { red: 0, blue: 0 },
    bots: [],
    started: false
  };
}

io.on("connection", (socket) => {
  console.log("connect", socket.id);

  // --- CREATE ROOM ---
  socket.on("create_room", ({ name }) => {
    let code;
    do { code = makeCode(); } while (rooms[code]);
    const room = makeRoom(code);
    rooms[code] = room;

    const team = "red";
    room.players[socket.id] = { id: socket.id, name, team, x: 240, y: 300, vx: 0, vy: 0, angle: 0, hasBall: false, energy: 100, exhausted: false, sprinting: false };
    socket.join(code);
    socket.roomCode = code;

    socket.emit("room_joined", { code, team, players: room.players, ball: room.ball, score: room.score, bots: room.bots });
    console.log(`Room ${code} created by ${name}`);
  });

  // --- JOIN ROOM ---
  socket.on("join_room", ({ name, code }) => {
    code = code.toUpperCase().trim();
    const room = rooms[code];
    if (!room) { socket.emit("room_error", "Room not found."); return; }
    if (Object.keys(room.players).length >= 8) { socket.emit("room_error", "Room is full."); return; }

    // alternate teams
    const redCount  = Object.values(room.players).filter(p => p.team === "red").length;
    const blueCount = Object.values(room.players).filter(p => p.team === "blue").length;
    const team = redCount <= blueCount ? "red" : "blue";
    const startX = team === "red" ? 240 : 720;

    room.players[socket.id] = { id: socket.id, name, team, x: startX, y: 300, vx: 0, vy: 0, angle: 0, hasBall: false, energy: 100, exhausted: false, sprinting: false };
    socket.join(code);
    socket.roomCode = code;

    socket.emit("room_joined", { code, team, players: room.players, ball: room.ball, score: room.score, bots: room.bots });
    io.to(code).emit("player_joined", { player: room.players[socket.id], players: room.players });
    console.log(`${name} joined ${code} as ${team}`);
  });

  // --- PLAYER STATE UPDATE ---
  socket.on("player_update", (state) => {
    const room = rooms[socket.roomCode];
    if (!room || !room.players[socket.id]) return;
    Object.assign(room.players[socket.id], state);
    socket.to(socket.roomCode).emit("player_state", { id: socket.id, ...state });
  });

  // --- BALL UPDATE (only the ball owner broadcasts) ---
  socket.on("ball_update", (ballState) => {
    const room = rooms[socket.roomCode];
    if (!room) return;
    Object.assign(room.ball, ballState);
    socket.to(socket.roomCode).emit("ball_state", ballState);
  });

  // --- GOAL ---
  socket.on("goal_scored", ({ team }) => {
    const room = rooms[socket.roomCode];
    if (!room) return;
    room.score[team]++;
    // reset positions
    const startPositions = { red: { x: 240, y: 300 }, blue: { x: 720, y: 300 } };
    Object.values(room.players).forEach(p => {
      const sp = startPositions[p.team];
      p.x = sp.x; p.y = sp.y; p.vx = 0; p.vy = 0; p.hasBall = false;
    });
    room.ball = { x: 480, y: 300, vx: 0, vy: 0 };
    io.to(socket.roomCode).emit("goal", { team, score: room.score, players: room.players, ball: room.ball });
  });

  // --- BOT ADD/REMOVE ---
  socket.on("add_bot", () => {
    const room = rooms[socket.roomCode];
    if (!room || room.bots.length >= 5) return;
    const botPositions = [
      { x: 700, y: 300 }, { x: 730, y: 200 }, { x: 730, y: 400 },
      { x: 760, y: 250 }, { x: 760, y: 350 }
    ];
    const pos = botPositions[room.bots.length];
    const bot = { id: "bot_" + room.bots.length, team: "blue", x: pos.x, y: pos.y, vx: 0, vy: 0, angle: Math.PI, hasBall: false };
    room.bots.push(bot);
    io.to(socket.roomCode).emit("bots_updated", room.bots);
  });
  socket.on("remove_bot", () => {
    const room = rooms[socket.roomCode];
    if (!room || room.bots.length === 0) return;
    room.bots.pop();
    io.to(socket.roomCode).emit("bots_updated", room.bots);
  });

  // --- EMOJI ---
  socket.on("emoji", ({ emoji }) => {
    socket.to(socket.roomCode).emit("player_emoji", { id: socket.id, emoji });
  });

  // --- TACKLE ---
  socket.on("tackle_success", ({ botId }) => {
    const room = rooms[socket.roomCode];
    if (!room) return;
    const bot = room.bots.find(b => b.id === botId);
    if (bot) { bot.hasBall = false; io.to(socket.roomCode).emit("bots_updated", room.bots); }
  });

  // --- DISCONNECT ---
  socket.on("disconnect", () => {
    const room = rooms[socket.roomCode];
    if (!room) return;
    delete room.players[socket.id];
    io.to(socket.roomCode).emit("player_left", { id: socket.id, players: room.players });
    if (Object.keys(room.players).length === 0) {
      delete rooms[socket.roomCode];
      console.log(`Room ${socket.roomCode} deleted (empty)`);
    }
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => console.log(`Server on port ${PORT}`));