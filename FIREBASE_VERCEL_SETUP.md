# Al-Bayan Qur'an Premio — Free Backend & Hosting Setup

This project runs **100% Free with NO credit card required**:
- **Database & Rules:** Firebase Cloud Firestore (Spark Free Plan — already created & live at `albayan-quran-premio-2026`).
- **File Storage (Images & Videos):** Cloudinary Free Plan (**25 GB / 25 monthly credits**, up to **100 MB per video** and **10 MB per image**, **no credit card required**).
- **Web Hosting:** Vercel Hobby Free Plan (connected to GitHub `ALTHAFASHRAF-1/al-bayan-quran-premio`).

---

## Step 1: Set Up Free Cloudinary Storage (2 Minutes, No Card)

1. Go to https://cloudinary.com/users/register_free and sign up for free (using Google, GitHub, or email — **no credit card required**).
2. On your Cloudinary **Dashboard**, copy your **Cloud name** (for example: `dxyz123abc`).
3. Click the **Settings (gear icon)** at the bottom-left -> **Upload** -> scroll to **Upload presets** -> click **Add upload preset**.
4. Set **Signing Mode** to **`Unsigned`**, copy the **Upload preset name** (e.g. `albayan_unsigned`), and click **Save**.
5. Open `public/firebase-config.js` and replace:
   ```js
   export const cloudinaryConfig = {
     cloudName: "YOUR_CLOUDINARY_CLOUD_NAME",
     uploadPreset: "YOUR_UNSIGNED_UPLOAD_PRESET"
   };
   ```
   *(Or reply to the assistant with your `cloudName` and `uploadPreset`, and I will update `public/firebase-config.js` and push to GitHub automatically!)*

---

## Step 2: Deploy on Vercel

1. Go to https://vercel.com/new and sign in with GitHub.
2. Import **`ALTHAFASHRAF-1/al-bayan-quran-premio`**.
3. Click **Deploy** (`vercel.json` automatically sets Output Directory to `public`).
