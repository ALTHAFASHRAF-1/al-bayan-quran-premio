export const firebaseConfig = {
  apiKey: "AIzaSyC8WtM6VwW4Bi1Uhz9fh_NWL_2pcGn8wfQ",
  authDomain: "albayan-quran-premio-2026.firebaseapp.com",
  projectId: "albayan-quran-premio-2026",
  storageBucket: "albayan-quran-premio-2026.firebasestorage.app",
  messagingSenderId: "597905909312",
  appId: "1:597905909312:web:4e6869f613989e5d4321a5"
};

export function isFirebaseConfigured() {
  return (
    firebaseConfig &&
    firebaseConfig.apiKey &&
    !firebaseConfig.apiKey.startsWith('YOUR_') &&
    firebaseConfig.projectId &&
    !firebaseConfig.projectId.startsWith('YOUR_') &&
    firebaseConfig.storageBucket &&
    !firebaseConfig.storageBucket.startsWith('YOUR_')
  );
}
