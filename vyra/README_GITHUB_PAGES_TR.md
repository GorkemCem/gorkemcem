# Vyra Admin — GitHub Pages (saf HTML/CSS/JavaScript)

Bu sürümde Node.js sunucusu yoktur. GitHub Pages yalnızca `index.html`, `styles.css`, `app.js` ve Firebase web ayar dosyasını sunar. Firebase Authentication ve Firestore işlemleri tarayıcıdaki Firebase Web SDK ile yapılır. Kimlik doğrulama incelemesi, uygulamada zaten kullanılan `verification-admin` Supabase Edge Function'ına Firebase ID token gönderir.

## Panelin özellikleri

- Firebase e-posta/şifre ile yönetici girişi ve `admin: true` custom claim kontrolü.
- Genel bakış sayacı: bekleyen doğrulama, şikâyet, engelleme ve kullanıcı profili.
- Kimlik doğrulama: `verification-admin` Edge Function'dan bekleyen başvuruları alır; profil fotoğrafı ve süreli selfie URL'sini gösterir; onay veya gerekçeli ret gönderir.
- Şikâyetler: `userReports` kayıtlarını listeler, filtreler, durum ve yönetici notu günceller.
- Engellemeler: `blocks` kayıtlarını listeler; kayıtları panelden silmez.
- Kullanıcı arama: UID, ad, soyad veya görünen ada göre Firestore profilini bulur.
- Genişletilmiş profil görünümü: kayıt tarihi, son görülme, profil tamamlama, VIP ve doğrulama durumu, fotoğraf/video sayısı.
- Kullanıcı geçmişi: kullanıcı hakkında yapılan şikâyetler, kullanıcının yaptığı şikâyetler için toplam sayı, engelleme kayıtları ve UID ile eşleşen yönetici işlemleri.
- Profil ekranı e-posta, telefon, doğum tarihi, konum koordinatı, cinsel yönelim ve köken gibi özel alanları göstermez.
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

## VIP yönetimi: kullanıcı arama ve süreli VIP verme

Kullanıcılar sayfasındaki arama UID, `name`, `firstName` ve `lastName` alanlarını kullanır. Birden fazla kelime yazıldığında ad ve soyad birlikte eşleştirilir. Kullanıcı kartından şu sürelerden biri seçilebilir:

- Günlük: 1 gün
- Aylık: 30 gün
- Yıllık: 365 gün

Mevcut VIP süresi henüz dolmadıysa yeni süre mevcut bitiş tarihine eklenir. VIP kaldırma işlemi `isVip: false` yazar ve `vipUntil` alanını temizler.

VIP yazma işlemi tarayıcıdan doğrudan Firestore'a yapılmaz. Firebase ID token içindeki `admin: true` custom claim sunucu tarafında doğrulanır; sonra ayrı `vyra-admin-users` Supabase Edge Function'ı Firestore REST API üzerinden yalnızca gerekli VIP alanlarını günceller. Her işlem `adminAuditLogs` koleksiyonuna yazılır.

### Edge Function kurulumu

Kaynak kodu repository kökündeki `supabase/functions/vyra-admin-users/index.ts` dosyasındadır. Kendi Flutter/Supabase projenin `supabase` klasörüne bu fonksiyonu kopyala.

1. Google Cloud'da ayrı bir servis hesabı oluştur: `vyra-admin-firestore`.
2. Bu servis hesabına yalnızca `Cloud Datastore User` (`roles/datastore.user`) rolünü ver ve JSON anahtarı oluştur. Bu anahtarı web repository'ye veya Flutter asset'lerine koyma.
3. Supabase CLI ile proje bağlantısı kurulu proje kökünde şu secret'ları kaydet:
   - `FIREBASE_PROJECT_ID` = `vyra-740b8`
   - `FIREBASE_SERVICE_ACCOUNT_JSON` = servis hesabı JSON dosyasının tam içeriği
4. Fonksiyonu Firebase token doğrulamasını kendi içinde yaptığı için Supabase gateway JWT kontrolünü kapatarak dağıt:

```bash
supabase functions deploy vyra-admin-users --no-verify-jwt
```

Fonksiyon, CORS için `https://www.gorkemcem.com` origin'ine izin verir. Yerel test gerekiyorsa izin verilen origin listesine kendi geliştirme adresini ekle.

### Profil görüntüleme ve yönetici engeli

- Kullanıcı arama sonuçlarından `Profili aç` ile fotoğraflar ve herkese açık profil alanları panel içinde görüntülenir. E-posta, telefon, doğum tarihi ve özel rıza alanları bu pencerede gösterilmez.
- `Uygulamayı engelle` işlemi hedef kullanıcının `users/{uid}` belgesine `adminBlocked: true` yazar. Flutter `AuthGate` bu alanı canlı dinler ve erişimi kısıtlanmış ekranı gösterir.
- `Erişimi aç` işlemi `adminBlocked: false` yazar; canlı Firestore akışı erişimi tekrar açar.
- Kullanıcı kartındaki Moderasyon araçları, uygulama içi `admin_warning` bildirimi gönderebilir; bu işlem cihazlara FCM push göndermez.
- 24 saat, 7 gün veya 30 gün süreli kısıtlamalar `adminBlockedUntil` alanına zaman damgası yazar. Kalıcı engelde bu alan boş kalır. Flutter AuthGate bitiş saatini kontrol eder ve süre dolduğunda oturumu yenileterek erişimi geri verir.
- Her uyarı, süreli kısıtlama, kalıcı engel ve engel kaldırma işlemi `adminAuditLogs` koleksiyonuna kaydedilir.
- Süreli kısıtlama seçenekleri 24 saat, 7 gün ve 30 gündür; ayrıca kalıcı engel seçeneği vardır. Kısıtlama nedeni zorunludur ve kullanıcının AuthGate ekranında gösterilir.
- Uyarılar `users/{uid}/notifications` alt koleksiyonuna `admin_warning` türüyle yazılır ve uygulama içi Bildirimler ekranında görünür. Bu sürüm uyarı için FCM push göndermez.
- Bu, `blocks` koleksiyonundaki kullanıcı-kullanıcı engelinden farklıdır. Uygulama genelinde yönetici erişim engelidir.
- Kritik güvenlik: Firestore'da `allow read, write: if true;` catch-all kuralı duruyorsa kullanıcı kendi belgesindeki `adminBlocked` alanını doğrudan değiştirebilir. Bu nedenle engeli üretimde güvenilir biçimde uygulamadan önce Firestore Rules güvenli şekilde düzenlenmeli ve tüm uygulama akışları Rules Emulator/Simulator'da test edilmelidir. Mevcut açık kural kaldırılmadan bu engel güvenlik kontrolü sayılmaz.
