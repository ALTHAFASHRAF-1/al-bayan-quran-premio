// Firebase Cloud Firestore Configuration (Spark Free Plan - No Card Required)
export const firebaseConfig = {
  apiKey: "AIzaSyC8WtM6VwW4Bi1Uhz9fh_NWL_2pcGn8wfQ",
  authDomain: "albayan-quran-premio-2026.firebaseapp.com",
  projectId: "albayan-quran-premio-2026",
  storageBucket: "albayan-quran-premio-2026.firebasestorage.app",
  messagingSenderId: "597905909312",
  appId: "1:597905909312:web:4e6869f613989e5d4321a5"
};

// Free File Storage via Cloudinary (No Credit Card Required - 25 GB Free, up to 100 MB/video)
// 1. Create a free account at https://cloudinary.com/users/register_free
// 2. Copy your "Cloud name" from the Dashboard
// 3. Go to Settings -> Upload -> Add upload preset -> Signing Mode: "Unsigned" -> Save
// 4. Paste both values below:
export const cloudinaryConfig = {
  cloudName: "YOUR_CLOUDINARY_CLOUD_NAME",
  uploadPreset: "YOUR_UNSIGNED_UPLOAD_PRESET"
};

export function isFirebaseConfigured() {
  return (
    firebaseConfig &&
    firebaseConfig.apiKey &&
    !firebaseConfig.apiKey.startsWith('YOUR_') &&
    firebaseConfig.projectId &&
    !firebaseConfig.projectId.startsWith('YOUR_')
  );
}

export function isCloudinaryConfigured() {
  return (
    cloudinaryConfig &&
    cloudinaryConfig.cloudName &&
    !cloudinaryConfig.cloudName.startsWith('YOUR_') &&
    cloudinaryConfig.uploadPreset &&
    !cloudinaryConfig.uploadPreset.startsWith('YOUR_')
  );
}
