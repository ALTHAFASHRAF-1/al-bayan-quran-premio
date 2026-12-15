# Al-Bayan Qur'an Premio — Firebase & Vercel Setup Guide

This project uses **Firebase Firestore** (database), **Firebase Storage** (profile pics, payment screenshots, and participant videos), and **Vercel** (global web hosting) so every participant and admin can use the site from any phone or computer.

---

## Step 1: Create & Configure Firebase Project

1. Go to [Firebase Console](https://console.firebase.google.com/) and click **Add project** (e.g., `al-bayan-quran-premio`).
2. **Enable Firestore Database**:
   - In the left sidebar, open **Build -> Firestore Database -> Create database**.
   - Start in **Test mode** (or paste the contents of `firestore.rules` into the **Rules** tab and click **Publish**).
3. **Enable Firebase Storage**:
   - In the left sidebar, open **Build -> Storage -> Get started**.
   - Paste the contents of `storage.rules` into **Storage -> Rules** and click **Publish**.
4. **Register a Web App & Copy Config**:
   - Click the **Gear Icon -> Project settings -> General -> Your apps -> `</>` (Web)**.
   - Copy the `firebaseConfig` object and paste it into `public/firebase-config.js`.

---

## Step 2: Deploy to Vercel

### Option A: Using Vercel CLI (Fastest)
1. Install Vercel CLI (once):
   ```powershell
   npm install -g vercel
   ```
2. Inside this project folder (`al-bayan`), run:
   ```powershell
   vercel --prod
   ```
   `vercel.json` is already configured with `"outputDirectory": "public"`, so it deploys cleanly as a fast global site.

### Option B: Using GitHub + Vercel Dashboard
1. Push this folder to a GitHub repository.
2. Go to [Vercel](https://vercel.com/new), import the repository, and click **Deploy** (leave Build Command empty; Output Directory is `public` from `vercel.json`).

---

## Step 3: Verify Multi-Device Access
- Open your live `https://<your-site>.vercel.app` URL on a phone and submit a registration.
- Log in as Admin (`albayan` / `2026premio`) from your computer to see the registration, approve & assign a Register ID + Password, and manage videos and quizzes in real time.
