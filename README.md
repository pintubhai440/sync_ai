# TaskPilot — Personal AI Task Coordination Agent

A multi-agent mobile platform built with **React Native (Expo Go)**, **Python FastAPI**, **LangGraph**, **Gemini**, and **PostgreSQL**.

## Architecture

- **Mobile Frontend (`/mobile`)**: React Native + Expo (`expo-av` voice input, `expo-speech` TTS, `expo-notifications` local reminder scheduling, `expo-web-browser` OAuth).
- **Backend (`/backend`)**: Python FastAPI running a 6-node **LangGraph** state machine:
  1. `Coordinator Agent` — decomposes text/voice instructions into sub-tasks
  2. `Information Retrieval Agent` — reads PostgreSQL + authorized Google Calendar, Google Tasks, and Gmail
  3. `Scheduling & Conflict Agent` — detects overlapping events and suggests priority time slots
  4. `Task-Planning Agent` — stages proposed events/tasks for user approval
  5. `Reminder Agent` — stages scheduled reminders for user approval
  6. `Coordinator Synthesis` — returns unified explanation + concise spoken summary
- **Database**: PostgreSQL (`users`, `oauth_connections`, `tasks`, `schedule_events`, `reminders`, `pending_approvals`, `agent_runs`).

---

## 1. Deploy Backend + PostgreSQL on Railway (via GitHub)

1. Push this repository to **GitHub**.
2. Open [Railway](https://railway.app) and click **New Project → Deploy from GitHub repo**.
3. Open **Settings → Root Directory** and set it to `/backend`.
4. Click **+ New → Database → Add PostgreSQL** in the same Railway project.
5. Open your Backend service **Variables** tab and set:
   - `GEMINI_API_KEY` = your Gemini API key from Google AI Studio
   - `DATABASE_URL` = reference `${{Postgres.DATABASE_URL}}`
   - `GOOGLE_CLIENT_ID` = *(optional, for live Calendar/Gmail/Tasks)*
   - `GOOGLE_CLIENT_SECRET` = *(optional)*
   - `GOOGLE_REDIRECT_URI` = `https://<your-railway-domain>.up.railway.app/api/integrations/google/callback`
   - `APP_SECRET_KEY` = any random 32+ character string
6. Generate a public domain under **Settings → Networking → Generate Domain**.
7. Verify `https://<your-railway-domain>.up.railway.app/health` returns `{"status": "ok"}`.

*(Zero-cost backup: `/backend/render.yaml` is also included for Render Web Service + Neon PostgreSQL.)*

---

## 2. Optional: Enable Real Google Calendar, Gmail & Tasks OAuth

1. In [Google Cloud Console](https://console.cloud.google.com), create a project and enable **Google Calendar API**, **Google Tasks API**, and **Gmail API**.
2. Configure **OAuth Consent Screen** as *External* in *Testing* mode and add your email (and judges' emails if needed) under **Test Users**.
3. Create an **OAuth Client ID (Web application)** and add this Authorized Redirect URI:
   - `https://<your-railway-domain>.up.railway.app/api/integrations/google/callback`
4. Copy the Client ID and Client Secret into Railway Variables.

---

## 3. Run the Mobile App in Expo Go

```bash
cd mobile
npm install
npx expo start
```

1. Install **Expo Go** on your Android/iOS phone.
2. Scan the QR code from the terminal.
3. Open the **Connect** tab inside the app, paste your **Railway HTTPS URL**, and tap **Save & Verify Connection**.
4. Tap **Connect Google Account** (optional) to authorize Calendar, Gmail, and Tasks.
5. Go to **Ask AI**, hold/tap **Voice** or type a request, inspect the **LangGraph Multi-Agent Trace**, and tap **Approve & Execute** on proposed actions.
