# Drakareth Online

This folder is the whole game, ready to put online:

| File | What it is |
|---|---|
| `index.html` | The game itself. |
| `server.js` | The game server. It sends the game to players, connects them to each other (multiplayer, chat, PvP, guilds, unique names), and saves their heroes. |
| `package.json` | Tells Node.js how to start the server, and that it needs one library (`ws`). |
| `.gitignore` | Keeps `node_modules` and the save file out of GitHub. |

You don't need Python's `http.server` or the old Colyseus `server` folder anymore. Keep the old folder as a backup if you like.

---

## 1. Try it on your own PC

1. Install **Node.js LTS** from https://nodejs.org if you don't have it. To check, run `node -v` in PowerShell.
2. In PowerShell:

   ```powershell
   cd C:\Users\Godof\Drakareth-Online
   npm install
   npm start
   ```

   You should see `Drakareth is running: open http://localhost:8080`.
3. Open **http://localhost:8080** in your browser. Open a second browser window, or another browser, and make a different hero. Both heroes now appear in the same world.
4. To stop the server, press `Ctrl + C` in PowerShell.

**Play with people on the same Wi-Fi:** run `ipconfig` and find your **IPv4 Address** (for example `192.168.1.23`). On the other device, open `http://192.168.1.23:8080`. If Windows asks whether Node.js may use the network, choose **Allow** for private networks.

---

## 2. Put it online for free (GitHub + Render)

This gives you one link, like `https://drakareth.onrender.com`, that anyone can open.

### A. Upload the files to GitHub

1. Make a free account at https://github.com.
2. Click **+** at the top right, then **New repository**. Name it `drakareth-online` and click **Create repository**.
3. Click **uploading an existing file**. Drag in `index.html`, `server.js`, `package.json`, `.gitignore` and `README.md`. Do **not** upload `node_modules` or `data.json`.
4. Click **Commit changes**.

### B. Run it on Render

1. Make a free account at https://render.com and sign in with GitHub.
2. Click **New**, then **Web Service**, and pick your `drakareth-online` repository.
3. Fill in:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** Free
4. Click **Create Web Service**. After a minute or two it shows **Live** and your link at the top of the page. That link is your game. Share it with anyone.

### C. Updating the game later

When you get a new `index.html`, open your repository on GitHub, click **Add file**, then **Upload files**, drop in the new `index.html`, and click **Commit changes**. Render notices and updates the game by itself in a minute or two. Do the same with a new `server.js` if I send one.

---

## 3. Good to know about the free plan

- **It sleeps when nobody is playing.** After 15 minutes with no players, Render pauses the server. The next person to open the link waits about a minute while it wakes up.
- **Server saves reset when it sleeps or updates.** Players don't lose their heroes, because every browser also keeps its own copy and sends it back to the server on the next visit. Names and guilds sign themselves back up as their owners log in.
- **For permanent saves:** switch the service to a paid instance on Render, add a **Disk** (for example mounted at `/var/data`), and add an environment variable `DATA_FILE` = `/var/data/data.json`.

A hero is tied to the browser it was made in. Clearing that browser's site data means starting over on that device.

---

## 4. Controllers and consoles

- Plug in or pair a controller (Xbox, PlayStation, Switch Pro or most others). The game switches to controller mode as soon as you press a button.
- The **Menu (Start)** button shows the full controller layout. In menus: D-pad to move, **A** to choose, **B** to close, **LB/RB** to switch tabs.
- **Xbox Series X|S and Xbox One:** open your link in **Microsoft Edge** on the console. Use **Menu → Full screen** for the best view.
- **PlayStation 5 and Nintendo Switch** don't have a normal web browser, so they can't open the game. Phones, tablets, PCs, Macs and the Steam Deck can.

---

## Settings (optional)

These are environment variables you can set on Render, under **Environment**:

| Name | Default | What it does |
|---|---|---|
| `PORT` | 8080 | Render sets this for you. |
| `DATA_FILE` | `data.json` next to `server.js` | Where saves are written. |
| `MAX_PLAYERS` | 200 | Most players connected at once. |
