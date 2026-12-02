# Vyra Admin — GitHub Pages (saf HTML/CSS/JavaScript)

Bu sürümde Node.js sunucusu yoktur. GitHub Pages yalnızca `index.html`, `styles.css`, `app.js` ve Firebase web ayar dosyasını sunar. Firebase Authentication ve Firestore işlemleri tarayıcıdaki Firebase Web SDK ile yapılır. Kimlik doğrulama incelemesi, uygulamada zaten kullanılan `verification-admin` Supabase Edge Function'ına Firebase ID token gönderir.

## Panelin özellikleri

- Firebase e-posta/şifre ile yönetici girişi ve `admin: true` custom claim kontrolü.
- Genel bakış sayacı: bekleyen doğrulama, şikâyet, engelleme ve kullanıcı profili.
- Kimlik doğrulama: `verification-admin` Edge Function'dan bekleyen başvuruları alır; profil fotoğrafı ve süreli selfie URL'sini gösterir; onay veya gerekçeli ret gönderir.
- Şikâyetler: `userReports` kayıtlarını listeler, filtreler, durum ve yönetici notu günceller.
- Engellemeler: `blocks` kayıtlarını listeler; kayıtları panelden silmez.
- Kullanıcı arama: UID veya görünen ada göre Firestore profilini bulur.
- İşlem geçmişi: `adminAuditLogs` koleksiyonuna kayıt ekler ve son kayıtları gösterir.

## 1) Firebase Web uygulaması oluştur

1. https://console.firebase.google.com/project/vyra-740b8/settings/general aç.
2. **Your apps / Uygulamalarınız** alanında `</>` Web uygulaması ekle.
3. Uygulama adını `Vyra Admin Web` yap. Firebase Hosting kurman gerekmez.
4. Firebase sana `firebaseConfig` nesnesi gösterecek.

## 2) Web ayar dosyasını oluştur

1. Kök dizindeki `firebase-config.js` dosyasını aç.
2. Firebase'in verdiği `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId` ve `appId` değerlerini yerleştir.
3. `projectId` kesinlikle `vyra-740b8` olmalı. `firebase-config.example.js` yalnızca örnek/yedek şablondur.

Firebase Web config / API key, Firebase istemci uygulamalarında kullanılan public proje tanımlayıcısıdır. Şunları **asla** bu dosyaya koyma:
- Firebase Admin service-account JSON veya `private_key`
- Supabase `service_role` / secret key
- Hosting parolası, Firebase kullanıcı parolası veya başka sunucu sırrı

`firebase-config.js` GitHub Pages için yayınlanan bir dosyadır; içeriğinin herkese görünür olduğunu varsay.

## 3) Firebase Authentication ayarı

1. Firebase Console → Authentication → Settings → Authorized domains bölümüne git.
2. Birazdan GitHub Pages URL'ini oluşturduğunda alan adını ekle. Örnek: `cemguven.github.io` (başına `https://` ve sonuna repo adını yazma).
3. Authentication → Sign-in method içinde Email/Password sağlayıcısının etkin olduğundan emin ol.
4. Giriş yapacağın Firebase kullanıcısında `admin: true` custom claim bulunmalı. Daha önce admin yetkisi verdiğin hesap kullanılabilir.

## 4) Supabase doğrulama Edge Function CORS

Panel, uygulamanın mevcut `verification-admin` Edge Function'ını çağırır:

`https://dufykoaxeyvkkwbdrmvn.supabase.co/functions/v1/verification-admin`

Tarayıcıdan çağrıldığı için bu function'ın CORS yanıtı GitHub Pages origin'ine izin vermelidir. `Access-Control-Allow-Origin` GitHub Pages adresini (veya kontrollü bir geliştirme sürecinde uygun origin listesini), `Access-Control-Allow-Headers` içinde `authorization, apikey, content-type` başlıklarını, `Access-Control-Allow-Methods` içinde `POST, OPTIONS` yöntemlerini kabul etmelidir. CORS hatası çıkarsa function'ın Edge Function kaynak kodunda bu izin güncellenmelidir.

## 5) GitHub'a yükle

1. GitHub'da `vyra-admin-panel` adlı repository oluştur.
2. GitHub Free kullanıyorsan GitHub Pages için repository public olmalıdır. GitHub Pages sitesinin kendisi internetten herkese açıktır; repository private olsa bile siteye gizli veri veya anahtar koyma.
3. Bu klasördeki dosyaların hepsini repository'nin köküne yükle: `index.html`, `styles.css`, `app.js`, `firebase-config.js`, `.nojekyll`.
4. `firebase-config.example.js` ve README de kalabilir; `firebase-config.js` zaten public olacaktır.
5. Repository → Settings → Pages → **Deploy from a branch** seç.
6. Branch `main`, folder `/(root)` seç ve Save bas.
7. GitHub'ın verdiği Pages adresini aç. Örnek: `https://GITHUB_KULLANICI_ADIN.github.io/vyra-admin-panel/`.

GitHub Pages URL'i kullanıcı adı ve repository adına göre oluşur; örnek URL'yi kendi adresinle değiştir.

## 6) Firestore güvenliği — kritik

Şu anki test Firestore Rules kuralın:

```javascript
match /{document=**} {
  allow read, write: if true;
}
```

Bu kural tüm Firestore verisini internete açık bırakır. Paneldeki `admin: true` kontrolü sadece arayüzdeki girişi saklar; Firestore Rules açıkken kötü niyetli biri panelin JavaScript'ini atlayıp Firebase Web SDK/REST üzerinden verileri okuyabilir veya değiştirebilir.

Bu nedenle:
- Bu statik paneli yalnızca kontrollü test için kullan.
- Gerçek selfie, şikâyet ve kullanıcı verileri için panelin yüklenmiş olması güvenli erişim sağlandığı anlamına gelmez.
- `allow read, write: if true;` kaldırılmadan ve bütün Vyra uygulama sorgularını kapsayan kurallar test edilmeden üretime / halka açık kullanıma geçme.
- Önceki katı kurallar eşleşmeleri ve sohbetleri bozmuştu; bu sebeple gelişigüzel genel kural yapıştırma. Tam kural seti, uygulamanın gerçek sorgularıyla Emulator/Rules Simulator üzerinde test edilerek hazırlanmalı.

## Statik sürümün kapsam sınırı

GitHub Pages sunucu tarafı kod çalıştırmaz. Bu yüzden bu sürüm Firebase Admin SDK gerektiren Authentication hesabını `disabled` yapma/yeniden etkinleştirme işlemini içermez. Kullanıcı araması profil bilgilerini görüntüler; hesap kapatma için sonradan Cloud Function / Edge Function gibi güvenli bir sunucu işlemi eklenmelidir.

## Güncelleme

HTML, CSS veya JS değiştiğinde dosyaları GitHub repository'ye yeniden yükle / commit et. GitHub Pages yeni statik sürümü otomatik yayımlar.
