# Marginalia Trader 8.13.0 — geliştirme raporu

Kaynak: `yazgac97-afk/marginalia-trader`, 8.12.3 (`65086b4`) üzerine. Talimat: `Marginalia-Trader-8.12.3-Claude-Code-TR.md`.
Bu turda talimatın teslim sırasındaki ilk basamak yapıldı: puanlama, kaynak doğruluğu, veri ve sayısal motor. Ayrıca dar ekranla ilgili iki somut hata giderildi. Ekran düzeni (bölüm 4), platform etkileşimleri (bölüm 5) ve ölçüm/cihaz testleri (bölüm 6) bu turda yapılmadı; ayrıntısı “Yapılmayanlar” başlığında.

## Başlangıç

- Kaynak mevcut, ZIP'e gerek kalmadı. Electron: `electron/main.cjs` ve preload, Vite ile derleniyor. Edition `VITE_EDITION=tradermath`; Android Capacitor projesi `android/` altında, `trader` flavor'ı ile. Paket adı: Marginalia Trader.
- Sürüm farkı: 8.12.3 kaynak = 8.12.3 paket; aradaki tek fark bu sürümün değişiklikleri.
- Önceden test altyapısı yoktu. `vitest` ve `happy-dom` eklendi, `npm test` komutu tanımlandı. GitHub derlemesi artık testler geçmezse durur.

## Bulgu tablosu

Önem: P0 veri kaybı/yanlış sonuç · P1 ana akışı engelleyen · P2 görsel.

| # | Önem | Bulgu (kanıt) | Platform | Durum | Test |
|---|---|---|---|---|---|
| 1 | P0 | Sınav: yazılı cevap puanlaması hata verince veya JSON eksik gelince kalan cevaplar 0 sayılıyordu (`exam.js`, `for (r of res) if (r.score === null) r.score = 0`). Modelden gelen herhangi bir `i` koşulsuz yazılıyordu. | Hepsi | **Düzeltildi** | `examgrade.test.js` (9) + uygulama içi akış |
| 2 | P0 | Sınav: yüzde, geçmiş ve zayıf konular puanlama bitmeden güncelleniyordu; aynı sınav birden fazla kaydedilebiliyordu. | Hepsi | **Düzeltildi** | aynı |
| 3 | P0 | Eşitleme: kitaplar dosya adı + boyutla eşleniyordu; içeriği farklı, adı ve boyutu aynı iki PDF'in notları birleşiyordu (`sync.js` `bookKey`). | PC ↔ telefon | **Düzeltildi** | `sync.test.js` (9) |
| 4 | P0 | İçe aktarma: adı ve boyutu aynı ama içeriği farklı yeni bir PDF “zaten var” sayılıp alınmıyordu (`importer.js`). | Hepsi | **Düzeltildi** | kod yolu; uygulamada denenmedi |
| 5 | P0 | Eşitleme: iki cihazda değişen not “yeni olan kazanır” ile tek tarafı siliyordu. | PC ↔ telefon | **Düzeltildi**, ikisi de tutuluyor | `sync.test.js` |
| 6 | P0 | Canlı çeviri: önbellek ve sayfa metni beklemeleri iptal kontrolünden önceydi; eski sayfanın sonucu yeni paneli boyayabiliyordu. Önbellek anahtarında model ve istem sürümü yoktu. | Hepsi | **Düzeltildi** | `translate.test.js` (5) |
| 7 | P1 | Opsiyon motoru: T ≤ 0 ve σ ≤ 0 aynı iskontosuz içsel değeri veriyordu. S=K=100, r=%5, T=1, σ=0 için call 0 çıkıyordu; doğrusu 4,87705755. Negatif girişler reddedilmiyordu. | Simülatörler, Formula Lab | **Düzeltildi** | `numeric.test.js` |
| 8 | P1 | Formula Lab'de Black–Scholes şablonu T=0 veya σ=0'da NaN veriyordu. | Formula Lab | **Düzeltildi**, aynı motora bağlandı | `numeric.test.js` |
| 9 | P1 | Formula Lab girişi `type="number"` olduğu için `0,05` boş sayılıyordu; %, bp desteği yoktu. | Hepsi | **Düzeltildi** | `numeric.test.js`, `formula.test.js` |
| 10 | P1 | Bazı simülatörlerde baz yönü yazmıyordu (“Basis”); maliyet girilmeden fark “profit” diye adlandırılıyordu. | Simülatörler | **Düzeltildi** (“Basis (F − S)”, “gross profit (before costs)”) | — |
| 11 | P1 | Not defterinde “kitap ekle” menüsü `Math.min(innerWidth−340, left)` ile konuyordu; 320 px'de −20 px'e taşıyordu. Not editöründeki menü de benzer durumdaydı. | Telefon, dar pencere | **Düzeltildi**, ortak `placePopover` | `popover.test.js` (6) |
| 12 | P1 | 640 px altında İçindekiler ve Lasso düğmeleri gizleniyordu, görünür bir alternatifi yoktu. | Telefon | **Düzeltildi**, More menüsüne eklendi | — |
| 13 | P1 | Çeviri düğmesinin açıklaması sabit “Translate → Turkish” idi. | Hepsi | **Düzeltildi**, seçili hedef dili gösteriyor | — |
| 14 | P1 | Dil ayarı: arayüz, AI yanıtı ve çeviri ayrı ayarlar; ancak çeviri hedefi üç yerde ayrı tutuluyor (`targetLanguage`, `docTarget`, `aiTranslateTo`). | Hepsi | **Açık**: birleştirme davranış değiştirir, onay gerekir | — |
| 15 | P1 | Seçimli sorularda otomatik ilerleme zorunlu; isteğe bağlı değil. | Hepsi | **Açık** | — |
| 16 | P2 | Simülatörlerde bazı kaydırıcılar sıfırı dışlıyor (Greeks: T ≥ 0,02). Motor artık sıfırı doğru hesaplıyor; kaydırıcı aralığı değiştirilmedi. | Simülatörler | **Açık** (bilinçli) | — |

## Ne değişti

### Sınav (P0)

Yeni modül `src/ui/examgrade.js`: puanlama ekrandan ayrıldı.

- **Durumlar:** her soru için *boş*, *bekliyor*, *değerlendirildi* ve *teknik hata* tutuluyor. Puanı kimin verdiği de kayıtlı: cihaz, AI ya da kullanıcı.
- **Hata 0 sayılmıyor:** teknik hata cevabı yanlışa çevirmiyor, cevap bekliyor durumunda kalıyor. Toplamda yalnızca geçerli puanlar sayılıyor.
- **Yerel değerlendirme:** çoktan seçmeli ve doğru/yanlış cihazda değerlendiriliyor; modele yalnızca yazılı cevaplar gidiyor.
- **Model yanıtı süzülüyor:** gönderilmemiş, tekrarlı, eski denemeye ait veya zaten puanlanmış kimlikler atılıyor. Puan yalnızca 0, 0,5 ya da 1 olabilir.
- **Bekleyen varken:** ekranda “2.5 / 3 points · 1 awaiting grading” yazıyor. Yüzde, geçmiş ve zayıf konular, tüm cevaplar puanlanana kadar yazılmıyor. Her sınav geçmişe bir kez giriyor.
- **Yeniden puanlama:** “Grade the waiting answers” yalnızca bekleyenleri gönderiyor. 90 saniye zaman aşımı var.
- **Çevrimdışı:** cevap anahtarına bakarak 0 / ½ / 1 ile kendin puanlayabiliyorsun, kaynağı “graded by you” olarak görünüyor. Geç gelen bir model yanıtı bu puanı değiştiremiyor.
- **Kalıcılık:** cevaplar ve puanlar kaydediliyor; uygulamayı kapatıp açınca “Resume / Open results” çıkıyor.
- **Kural baştan görünüyor:** “unanswered = 0 points”.
- **Çift gönderim yok:** süre dolması, çift tıklama ve basılı tutulan Enter tek gönderim yapıyor.

### Eşitleme ve içe aktarma (P0)

Yeni modül `src/bookid.js`.

- **Eşleştirme:** kitaplar önce kimlikle, sonra içerik özetiyle (SHA-256) eşleşiyor. Ad ve boyut yalnızca aday buluyor. İçerik özeti farklıysa iki ayrı kitap sayılıyor.
- **Belirsiz eşleşme:** bir tarafta özet yoksa birleştirme yapılmıyor. Uzak kitap kendi notlarıyla ayrı kalıyor ve kütüphanede “Same name as a book here — link the file to confirm” yazıyor.
- **Dosyası olmayan kitap:** kartta görünür bir “File not on this device — Link the file” yazısı var. Bağlarken içerik özeti tutmazsa uyarı çıkıyor.
- **Çakışan notlar:** son eşitlemeden beri iki cihazda değişen not veya alıntıda seninki yerinde kalıyor, öbürü yanına “çakışma kopyası” olarak ekleniyor. Kopyanın kimliği sabit, bu yüzden tekrar almak kopya çoğaltmıyor.
- **Özet:** eşitleme sonucunda yeni, güncellenen, silinen, ayrı tutulan kitap ve iki sürümü korunan not sayıları gösteriliyor.
- **Son eşitleme zamanı:** telefonda içe veya dışa aktarma da son eşitleme zamanını yazıyor.

### Canlı çeviri (P0)

`TranslatePanel` (`sidepanels.js`):

- **İşin kimliği sabit:** her iş, ilk beklemeden önce kitabını, sayfasını, dilini, modelini ve iş numarasını sabitliyor.
- **Eski iş boyayamıyor:** her beklemeden sonra (önbellek, sayfa metni, akan her parça) hâlâ güncel iş mi diye bakıyor. Değilse hiçbir şey çizmiyor.
- **Önbellek anahtarı:** kitap, dil, model ve istem sürümünü (`v2`) içeriyor. Eski anahtarlardaki kayıtlar da okunuyor.
- **Ağsız görüntüleme:** kayıtlı çeviri ağ veya API anahtarı olmadan da görünüyor. Önbellek kapalıyken okuma yapılıyor ama yazma yapılmıyor.
- **Metinsiz sayfa:** eski çıktı temizleniyor ve OCR öneriliyor.

### Sayısal motor (P1)

- **`bs()` (`src/sims/math.js`):**
  - T = 0 → vade sonu ödemesi.
  - σ = 0 → $A = S e^{-qT}$, $B = K e^{-rT}$; call $=\max(A-B,0)$, put $=\max(B-A,0)$.
  - Geçersiz girişler gerekçeyle reddediliyor.
  - Kırılma noktasında tanımsız olan duyarlılıklar `undefinedAt` ile açıkça bildiriliyor.
- **Formula Lab'deki Black–Scholes şablonu** aynı motoru kullanıyor.
- **Sayı girişi (`src/numparse.js`):**
  - `0,05` = `0.05`.
  - `%5`, `5%` ve `500 bp` → 0,05 olarak okunuyor; dönüşüm girişin altında önizleniyor.
  - Binlik ayracı belirsizse (ör. `1,234`, `1.234,5`) tahmin edilmiyor, gerekçeyle reddediliyor.
  - Boş giriş “değer yok” sayılıyor, sıfır değil.
  - Hatalı girişte eski sonuç kaldırılıyor. ↑/↓ ile adım adım değiştirme korundu.

### Dar ekran (P1)

- `placePopover` (`dom.js`) menünün gerçek boyutunu ölçüyor ve görünür alanı, kenar boşluklarını ve ekran klavyesini (visualViewport) hesaba katıyor. Aşağıda yer yoksa yukarı açılıyor, sığmıyorsa kaydırılabiliyor.
- Kullanıldığı yerler: More menüsü, Not defteri kitap seçimi, not editörü menüsü.

## Testler

Komut: `npm test` (= `vitest run`). Bu ortamda gerçek çıktı: **6 dosya, 44 test, 44 geçti.**

| Dosya | Kapsam |
|---|---|
| `tests/examgrade.test.js` | Talimattaki senaryo: 2 yerel doğru, 1 tane 0,5, 1 zaman aşımı → “2.5 / 3 · 1 awaiting”, yüzde yok; tekrar denemede 1 → 3.5 / 4 ve %87,5. Ayrıca bozuk JSON, ağ hatası, bilinmeyen/tekrarlı/eski kimlik, aynı yanıtın iki kez gelmesi, kendi puanının korunması, boş cevaplar. |
| `tests/sync.test.js` | Adı ve boyutu aynı iki farklı PDF, özetsiz aday, yeniden adlandırılmış kopya, yeni baskı, aynı veriyi üç kez almak, iki cihazda değişen not, silinen kaydın geri gelmemesi. |
| `tests/translate.test.js` | 12 → 13 → 14 hızlı geçiş + TR → EN: 12'nin yerel okuması ve geç akan parçalar en son gelse de yalnızca 14 EN görünüyor. Ayrıca kayıtlı çeviri ağsız, önbellek kapalıyken yazmama, metinsiz sayfa. |
| `tests/numeric.test.js` | call ≈ 4,87705755 / put = 0, T = 0, geçersiz girişler, put-call paritesi, σ → 0 yakınsaması, r = q, Greeks'in sonlu farklarla ve birimleriyle (vega/rho puan başına, theta günlük) karşılaştırılması. Ayrıca sayı girişi. |
| `tests/formula.test.js` | Kabul formülü $F = S e^{(r-q)T}$: S=100, r=%5, q=%2, T=1 → 103,04545 ve F − S = 3,04545; q = %5 → 100. |
| `tests/popover.test.js` | 320/360/390/412 px'de menü ekranda kalıyor; yukarı açılma; sağa hizalama. |

**Uygulama içi doğrulama** (Vite geliştirme sunucusu + Chrome, sahte AI yanıtları):
- Sınav: 4 soru oluşturuldu, cevaplandı, Finish'e çift tıklandı. AI yalnızca bir yazılı cevabı 0,5 verdi. Ekranda “2.5 / 3 points · 1 awaiting grading” görüldü. Yeniden denemede AI 500 hatası döndü; sonuç değişmedi, cevap 0'a dönmedi. Üçüncü denemede kalan cevap 1 aldı: “3.5 / 4 points · 87.5%”. Geçmişte tek kayıt oluştu.
- Bu bir tarayıcı testidir; gerçek cihaz testi olarak raporlanmıyor.

**Yapılmayan testler:**
- Regresyon testleri eski 8.12.3 koduna karşı çalıştırılıp “önce kırmızıydı” diye kanıtlanmadı.
- Gerçek Windows'ta DPI/ölçek, Z Fold'da kapak ↔ iç ekran, uçak modu, düşük disk, 500 kitap / 10.000 not, performans (100 ms / 300 ms p95), 20 belge aç-kapa sonrası bellek ölçümü yapılmadı.
- Eşitleme testleri sahte veritabanıyla yapıldı. İki gerçek cihaz arasında, gerçek bir Drive/OneDrive klasöründe denenmedi.

## Yapılmayanlar (bu tur)

- **Bölüm 4 (ekranlar):**
  - Yapılmayanlar: ana ekranın yeniden düzenlenmesi, tek girişli arama, bölüm ağacı + tek aktif panel düzeni, odak modu, “Açıkla · Çevir · Not al · Diğer” seçim menüsü, PDF'de basılı sayfa ile fiziksel sayfanın ayrılması, otomatik kayıt durumları, OCR yan yana düzeltme, tek “çalışma kaydı”, AI kaynak satırı vurgusu, sesli okuma kontrolleri, “Bugün” görünümü ve “Nerede hata yaptım?” sınıflandırması.
  - Bu aşamada bu kadar geniş değişiklik mevcut özellikleri yeniden düzenlemek demek. Senin kuralın “istemediğim şeyi değiştirme” olduğu için ayrı onay istiyorum.
- **Bölüm 5:**
  - Windows kısayol envanteri ve çakışma çözümü, ayrılan pencerelerin tema ve dili izlemesi, monitör çıkarıldığında ekran dışı pencere.
  - Android ana gezinme (Kütüphane/Çalış/Notlar/Diğer), geri hareketi sırası, menteşe farkındalığı, 48 dp dokunma alanları, kontrast denetimi.
- **Aynı yarış koruması** AI sohbeti, arama, OCR ve sesli okumada denetlenmedi; yalnızca canlı çeviride yapıldı.
- **Çeviri hedefinin tek ayara indirilmesi** (bulgu 14) yapılmadı.

## Açık riskler

- **Eski kitaplarda içerik özeti yok:** bunlar ilk eşitlemede bir kez hesaplanıyor. O zamana kadar ad ve boyutu aynı iki kitap “ayrı tutulur”; yani birleşmez, bağlaman gerekir. Veri kaybı yok, ama bir kerelik “Link the file” adımı çıkabilir.
- **Çakışma tespiti cihaz saatine dayanıyor:** son eşitleme zamanı cihazın saatiyle tutuluyor. Saati çok kaymış bir cihazda çakışma kopyası gereğinden fazla veya az oluşabilir; ama iki taraftan biri sessizce silinmez.
- **Sınav kaydı:** yeni sınav kaydı biçimi eski geçmişle uyumlu (`pct`, `n`, `topics` korunuyor), yeni alan olarak `got` eklendi. Eski geçmiş aynen okunuyor.

## Çalıştırma, sürüm geçişi, geri alma

```
npm ci
npm test                                   # 44 test
VITE_EDITION=tradermath npx vite build     # web paketi
# Windows ve APK: GitHub Actions (tradermath.yml) → Releases “latest”
```

- **Güncelleme:** 8.12.3 üzerine kurulur, veri klasörü aynıdır (`Tradermath Course`). Şema değişmedi: kitap kaydına `digest`, sınav kaydına `got` ve yeni bir önbellek anahtarı (`<kitap>:exam:open`) eklendi. Hepsi isteğe bağlı alan; eski sürüm bunları yok sayar.
- **Geri alma:** 8.12.3 Setup veya ZIP'i tekrar kurulabilir. Yeni alanlar eski sürümde zararsızdır. Çakışma kopyası olarak eklenen notlar eski sürümde normal not olarak görünür.
- **Temiz kurulum ile güncellemenin ayrı sonuçları:** gerçek Windows makinede denenmedi.
- **Android APK:** imza anahtarı repoda tanımlı olmadığı için hata ayıklama anahtarıyla imzalanıyor. 8.12.3'ün üstüne kurulmaz; önce eski sürümü kaldırmak gerekir.

## Son kontrol zinciri

Talimattaki zincir: belgeyi aç → denklemden kaynaklı kart üret → telefona aktar → çevrimdışı çöz → hatanın kaynağına dön → cihaz değiştir → not tek kopya.

**Bu turda nerede durdu:** zincirin hesap kısmı (formül, %5 → 103,04545 → q = %5 → 100) ve eşitlemede “tek kopya / iki sürüm” kuralları testlerle doğrulandı. Gerçek iki cihazla uçtan uca zincir yürütülmedi. Bu yüzden 8.13.0 **yayına hazır olarak tanımlanmıyor**: test sürümüdür.
