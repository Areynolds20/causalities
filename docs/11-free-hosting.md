# Free Hosting (Works from a Chromebook)

You do not need to install anything locally. Both options below are free, run in the cloud, and let your players join from any browser.

| | **GitHub Codespaces** (recommended) | **Render** (quick look) |
|---|---|---|
| Cost | Free monthly allowance on a personal account (about 60 hours a month on the default 2-core machine) | Free web service |
| Keeps campaigns | **Yes.** They stay in the codespace until you delete it. | **No.** The disk is wiped whenever the service sleeps or restarts. |
| Availability | While your codespace is running (you start it for a session) | Always reachable. It sleeps after 15 minutes without traffic and takes about a minute to wake. |
| Best for | Real play sessions with friends | Showing someone the game for a few minutes |

Prices and limits belong to GitHub and Render and can change. Check their current pages.

## Step 1: Put the project on GitHub (both options)

1. Sign in to github.com, or create a free account.
2. Click **New repository**. Name it `causalities` (private is fine), leave every box unticked, and click **Create repository**.
3. On the empty repository page, click the **uploading an existing file** link.
4. On the Chromebook, prepare the files:
   1. Open the downloaded `causalities.zip` in the **Files** app. ChromeOS opens zips like folders.
   2. In the Files app ⋮ menu, turn on **Show hidden files**. This is important: the `.devcontainer` folder must be uploaded too.
   3. Open the `causalities` folder and select everything (**Ctrl+A**).
5. Drag the selection onto the GitHub upload page, wait for the uploads to finish, then click **Commit changes**. There are fewer than 100 files, which is within GitHub's upload limit.
6. Check that `.devcontainer` and `render.yaml` appear in the repository's file list.

## Option A: GitHub Codespaces

1. In your repository, click **Code**, open the **Codespaces** tab, and choose **Create codespace on main**.
2. Wait 2–3 minutes. The codespace installs, builds and **starts the server automatically**, and a tab with the game should open. If it does not, open the **Ports** panel at the bottom and click the globe icon next to port **3000**.
3. **Let your players in:**
   1. In the **Ports** panel, right-click port 3000, choose **Port visibility**, then **Public**. The start script tries to do this for you.
   2. Copy the forwarded address, which looks like `https://<name>-3000.app.github.dev`.
4. **Play:**
   1. Register an account. You will be the DM.
   2. Click **Create demo campaign**.
   3. In the **Campaign** tab, click **Copy invite link** and send it to your players.
   4. When they have joined, give them heroes in the **Characters** tab.
5. **Next session:** go to github.com/codespaces and open the same codespace. The server restarts by itself, and your campaigns are still there.

**Tips**

* A codespace stops after a period of inactivity in the codespace itself (30 minutes by default). Before a session, raise the limit to 240 minutes under **GitHub Settings → Codespaces → Default idle timeout**, and keep the codespace tab open while you play.
* If the game does not load, open the codespace terminal and run `bash .devcontainer/start.sh`. The log is at `/tmp/causalities.log`.
* Stop the codespace when you finish, from github.com/codespaces, so it doesn't use up the free hours.

## Option B: Render

1. Sign up at render.com with your GitHub account.
2. Choose **New**, then **Blueprint**. Pick the `causalities` repository and click **Apply**. Render reads `render.yaml`.
3. Wait for the build (a few minutes). Your game is then at `https://causalities-….onrender.com`.
4. Register, then click **Create demo campaign**.

Remember: on the free plan, **everything is wiped whenever the service sleeps or restarts**, including accounts and campaigns. That makes it good for a demo, not for a campaign.

## Option C: Linux on the Chromebook itself

If your Chromebook allows it (school or work devices often don't), go to **Settings → About ChromeOS → Developers → Linux development environment** and turn it on. In the Linux terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash && source ~/.bashrc
nvm install 22
cd ~/causalities           # copy the unzipped folder into "Linux files" first
npm ci && npm run build && npm run serve
```

Then open `http://localhost:3000` in Chrome. Players on other devices cannot reach a Chromebook-local server without extra network setup, so use Option A for remote play.
