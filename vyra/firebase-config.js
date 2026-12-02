// Firebase Console > Project settings > General > Your apps > Web app
// Buraya yalnızca Firebase Web uygulama ayarlarını yapıştır.
// Firebase web config ve API key public tanımlayıcılardır; Admin JSON / private key değildir.
export const firebaseConfig = {
  apiKey: "WEB_API_KEY_BURAYA",
  authDomain: "vyra-740b8.firebaseapp.com",
  projectId: "vyra-740b8",
  storageBucket: "vyra-740b8.firebasestorage.app",
  messagingSenderId: "1056148957833",
  appId: "WEB_APP_ID_BURAYA"
};

// Bu değer Flutter uygulamasında da bulunan Supabase publishable key'dir.
// service_role / secret key kullanma.
export const supabaseConfig = {
  url: "https://dufykoaxeyvkkwbdrmvn.supabase.co",
  publishableKey: "sb_publishable_xpHWiySWLkYXkQ1myXFSnA_afbifBlh"
};
