# Marginalia Trader 8.14.0 (TEST) — düzeltme raporu

22 Aralık 2026 · 8.13.1 (`a5f826e`) üzerine · dal `test/8.14.0`, derleme `5681b28`

**Test sürümü, yayınlanmadı.** Talimat: `Marginalia-Trader-8.13.1-Claude-Code-Duzeltme-TR.md`

## Özet

### Masaüstü

- Panel açılınca kitabın yazısı küçülmüyor. Yüzde gerçek ölçeği ve modunu yazıyor.
- Simülatör kitabı örtmüyor, yanında ayrı sütun olarak duruyor.
- Seçim menüsünde Açıkla, Çevir ve Vurgula tek tıkla çalışıyor.
- Paketlenmiş uygulama gerçek bir Windows bilgisayarda (GitHub) açıldı; 9 kontrolün hepsi geçti.

### Telefon (412 px)

- AI düğmesi ekranda. İkincil araçlar “Daha fazla” menüsünde adıyla duruyor.
- + düğmeleri artık yazının ve formülün üstüne binmiyor.
- Panel üç boyda açılıyor: dar, yarım, tam.
- APK bir Android 14 emülatöründe kuruldu ve açıldı. Akış testleri ise tarayıcıda, telefon ölçüsünde yapıldı.

### Fold (884 px, açık)

- Kitap ve panel yan yana: 540 px kitap, 344 px panel.
- Panel boyutu gerçekten değişiyor; bildirim ölçülen yüzdeyi yazıyor.
- 412 → 884 → 412 geçişinde sayfa, seçim, taslak soru ve açık araç korunuyor.
- Katlama pencere boyutu değiştirilerek denendi, gerçek cihazda denenmedi.

## Bulgular

| No | Konu | 8.13.1 | 8.14.0 | Sonuç |
|---|---|---|---|---|
| A1 | Masaüstü çalışma alanı | Panel yazıyı küçültüyordu; arama panelinin kapatması ekran dışındaydı | Sabit yakınlaştırmada yazı değişmiyor; simülatör kitabın yanında | düzeltildi ve geçti |
| A2 | Telefonda ekran dışına çıkan eylemler | AI düğmesi tamamen ekran dışındaydı | Her düğme ekranda; diğerleri Daha fazla’da adıyla | düzeltildi ve geçti |
| A3 | Formülün üstüne binen + düğmeleri | + düğmesi 7 yerde yazının üstündeydi | 0 örtüşme | düzeltildi ve geçti |
| A4 | Fold ve telefonda panel boyutu | Boyut düğmesi panel yerine yalnızca bildirimi değiştiriyordu | Panel gerçekten değişiyor; açık Fold yan yana | düzeltildi ve geçti |
| A5 | Kaynak ve dil doğruluğu | Yanıtın kaynağı yanlış sayfaya bağlanabiliyordu | Kaynak soru anında sabit; tıklayınca sayfa ve pasaj | düzeltildi ve geçti |
| B1 | Seçim menüsü | Fare satır sonunu geçince alttaki satırlar da seçiliyordu | Seçim tam; Açıkla, Çevir, Vurgula tek dokunuş | düzeltildi ve geçti |
| B2 | Topic | Telefona fare ve Ctrl+V öneriyordu | Alan seç ve Görsel ekle düğmeleri | düzeltildi ve geçti |
| B3 | Kütüphane kartları | Menüler hizasız; okumadan “<1 dk” | Hizalı; “Henüz okuma yok” | düzeltildi ve geçti |
| B4 | Vurguları tek tek açıklama | Sıfır kayıtta Önceki ve Sonraki açıktı | Yalnızca “Kitaba dön ve metin seç” | düzeltildi ve geçti |
| B5 | Basis convergence simülatörü | 4,5 yazınca 45 oluyordu; boş kutu 0’dı | 4,5 doğru okunuyor; geçersiz girişte uyarı | düzeltildi ve geçti |
| B6 | Klavye ve sınav | S ve G arkadaki kitapta çalışıyordu; çift dokunuş soru atlatıyordu | Tuşlar kitaba gitmiyor; soru başına tek yanıt | düzeltildi ve geçti |

## Ek bulgular

- **Aynı anda iki kayıt birbirini siliyordu.** Kitabın kaydına aynı anda iki şey yazılınca (örneğin sayfa konumu ve süre) biri kaybolabiliyordu. 8.13.1’de testle gösterildi (FLOW.5), düzeltildi.
- **Hızlı elde seçim kayboluyordu.** Bu hatayı yeni kod getirmişti; teslimden önce GitHub’daki test yakaladı. Metni seçip hemen Ara’ya basınca işaret siliniyordu. Düzeltildi ve teste eklendi (A1.10).
- **“Kitabın buraya kadarı” ilk sayfayı atlıyordu.** Düzeltildi (pages.test.js).
- **Türkçe arayüzde soru kutularının ipucu İngilizce kalıyordu.** Çeviri metin kutularını tümüyle atlıyordu. Düzeltildi (FLOW.4).

## Tasarım seçimleri

- Seçim menüsünde **Akıl yürütme** ve **Mekanizma**, Daha fazla’nın içine taşındı. Chat ve AI’a sor görünür kaldı.
- Telefonda AI tam boy, arama üçte bir boy açılıyor.
- Panel boyutu düğmesi artık sırayla değiştirmiyor, menü açıyor.
- Türkçe arayüzde “Chat” sözcüğü olduğu gibi kaldı.
- Esc, chat penceresini ve sabitlediğin pencereleri kapatmıyor; onları kendi × düğmesi kapatıyor.

## Madde madde

### A1 · Masaüstü çalışma alanı (Davranış hatası)

- Önce: Panel açılınca sayfa 1000 px’ten 752 px’e iniyor, altta hâlâ %100 yazıyordu. Yakınlaştırma elle seçilmiş olsa bile yazı yüksekliği 29,0 px’ten 21,8 px’e düşüyordu. Arama paneli 520 px açılıyor, kapatma düğmesi 1823. pikselde, yani 1600 px’lik ekranın dışında kalıyordu. Simülatör sayfanın 299 px’ini örtüyor ve metni karartıyordu. Aramaya geçince seçili formülün işareti kayboluyordu.
- Neden: Yüzde değeri gerçek ölçek değildi, “genişliğe sığdır”a göre orandı; genişlik değişince sayfa yeniden ölçekleniyor, oran aynı kalıyordu. Bütün sekmeler tek bir panel genişliğini paylaşıyordu. Sekmeler sığmayınca satır gizlice yana kayıyordu.
- Şimdi: Yüzde artık gerçek ölçek (%100 = gerçek boyut) ve yanında modu yazıyor. Üç ayrı seçim var: Genişliğe sığdır, Sayfaya sığdır, sabit yakınlaştırma. Sabit seçimde panel yazıyı küçültmüyor. Arama 400 px açılıyor; kısa işler ve uzun yanıtlar kendi genişliğini ayrı hatırlıyor. Ayırıcı fareyle ve ok tuşlarıyla çalışıyor, çift tıklama sıfırlıyor. Simülatör kitabın yanında ayrı bir sütun. Seçtiğin formül, panelde çalışırken işaretli kalıyor.
- Dosyalar: pdfviewer.js, readerparts.js (yeni), reader.js, sims/index.js, sims.css, styles.css
- Test: A1.1–A1.10
- Sonuç: **düzeltildi ve geçti (A1.9 odak ve sayfa sıçraması: mevcut sürümde geçti)**
- Açık risk: —

### A2 · Telefonda ekran dışına çıkan eylemler (Davranış hatası)

- Önce: 412 px ekranda AI düğmesi 442–486. piksellerdeydi, yani tamamen dışarıdaydı. Sağ kenardaki turuncu parça Chat düğmesiydi (398–436). 360 px’te “Daha fazla” düğmesi de taşıyordu. Yakınlaştırma düğmelerinin üstünde başka düğmeler duruyordu. Sayfa sayacı “Page 4 (9…” diye kesiliyordu.
- Neden: Üst çubuk dokuz düğmeyi 412 px’e sığdırmaya çalışıyor, sığmayanı sessizce dışarıda bırakıyordu. Altta sayaç, yakınlaştırma ve üç yüzen düğme aynı satırdaydı.
- Şimdi: Üst çubukta geri, başlık, alan seçimi, Daha fazla ve AI kaldı; kalan her şey “Daha fazla” menüsünde adıyla duruyor. Başlığa dokununca tam kitap ve bölüm adı açılıyor. Alt satırda yalnızca sayfa sayacı ve yakınlaştırma var. Kapsam, tam adlarıyla tek menü; seçim yoksa nedenini yazıyor. Panelde açık aracın adı görünüyor, diğerleri “Araçlar” menüsünde. Sekme ve kapatma hedefleri en az 44×44.
- Dosyalar: reader.js, readerparts.js, aipanel.js, layers.js (yeni), styles.css
- Test: A2.1–A2.8 (360, 390, 412 px; TR ve EN uzun ad)
- Sonuç: **düzeltildi ve geçti (A2.7 klavye alanı ve A2.8 Geri tuşu: mevcut sürümde geçti)**
- Açık risk: Klavye, ekran yüksekliği küçültülerek denendi; gerçek Android klavyesi denenmedi.

### A3 · Formülün üstüne binen + düğmeleri (Görsel kusur)

- Önce: Telefonda uzun yanıtta 7 yerde + düğmesi yazının ya da formülün üstündeydi (örneğin “≈ 0,16” üzerinde 18×19 px, “flips” üzerinde 23×17 px). Masaüstü ve Fold’da da vardı.
- Neden: Düğmeler paragrafın sağ üst köşesine, yazı için yer ayrılmadan konuyordu.
- Şimdi: Fareyle kullanımda sağda ayrı bir şerit, dokunmatikte paragrafın altında ayrı bir satır var. Sığmayan uzun denklem yalnızca kendi kutusunda yana kayıyor.
- Dosyalar: answeredit.js, styles.css
- Test: A3.1 (%100, %125, %150; dört yerleşim), A3.2
- Sonuç: **düzeltildi ve geçti (A3.2 ikinci paragrafa örnek ve geri alma: mevcut sürümde geçti)**
- Açık risk: —

### A4 · Fold ve telefonda panel boyutu (Davranış hatası + tasarım tercihi)

- Önce: Boyut düğmesi 900 px altında gizliydi. Betik yine de basınca bildirim “⅓” diyor, panel yerinden oynamıyordu. Boş arama paneli Fold’da ekranın %82’sini, telefonda %90’ını kaplıyordu. Katlayıp açınca seçim kayboluyordu.
- Neden: Tahmin doğruydu: masaüstü genişlik komutu, yüksekliği sabit olan alt panele uygulanıyordu. Bildirim de ölçümden değil, basılan düğmeden geliyordu. F032–033 çekimlerinde gizli düğmeye benim çekim betiğim basmıştı.
- Şimdi: Genişlik ve yükseklik artık ayrı tutuluyor. Açık Fold yan yana başlıyor (540 px kitap, 344 px panel); altta ve tam ekran seçenekleri var. Telefonda dar, yarım ve tam boy hem tutamaktan hem düğmeyle seçiliyor. Bildirim, yerleşim bittikten sonra ölçülen yüzdeyi yazıyor. Ulaşılamayan boyut sunulmuyor.
- Dosyalar: readerparts.js, styles.css, pdfviewer.js
- Test: A4.1–A4.6
- Sonuç: **düzeltildi ve geçti**
- Açık risk: 412 → 884 → 412 geçişi pencere boyutu değiştirilerek denendi; gerçek katlama denenmedi.

### A5 · Kaynak ve dil doğruluğu (Davranış hatası)

- Önce: PDF 9’dan sorup yanıt gelmeden PDF 10’a geçince yanıtın kaynağı PDF 10’a bağlanıyordu (üç soru yolunda da). Bitmiş yanıtlardaki [p. 9] bağlantısı tıklanmıyordu. Bir sonraki sayfadaki vurgu, bulunduğun sayfanın adıyla kaydediliyordu. Kaynağa gidince geri dönüş yoktu. Dil ve önbellek testi ise 8.13.1’de zaten geçti: T022’deki İngilizce metin sahte yanıttandı.
- Neden: Kaynak, istek hazırlandıktan sonra o anki sayfadan okunuyordu. 8.11.0’da gelen yanıt içi düzenleme, yanıtı bağlantısız olarak yeniden çiziyordu.
- Şimdi: Kimlik tek: kitap ve fiziksel sayfa. Basılı numara ayrıca saklanıyor, sabit kayma varsayılmıyor. Her yerde “Kitap s. 4 · PDF 9/96” yazıyor. Sayfaya git kutusu hangi numarayı beklediğini söylüyor; aynı numara iki sayfada varsa ikisini de gösteriyor. Kaynak soru anında sabitleniyor. Yanıt, sınav, alıntı, not ve sohbetten kaynağa gidince pasaj işaretleniyor ve “Geri dön” çıkıyor. Kaynaklı kopyalama artık basılı numarayı kullanıyor.
- Dosyalar: pdfviewer.js, aipanel.js, cites.js (yeni), readerparts.js, sources.js, quotes.js, cite.js
- Test: A5.1–A5.8, FLOW.2, FLOW.3, pages.test.js
- Sonuç: **düzeltildi ve geçti (A5.8 dil, önbellek, ters sırada yanıt: mevcut sürümde geçti)**
- Açık risk: Eski notlarda kayıtlı “Page 4 (9) of 96” yazıları olduğu gibi duruyor; bağlantıları çalışıyor.

### B1 · Seçim menüsü (Davranış hatası + tasarım tercihi)

- Önce: Fareyi satır sonunun 2 px ötesinde bırakınca alttaki satırlar da seçiliyordu. Sekiz düğme menünün çerçevesinden taşıyordu. Çevir iki dokunuş istiyordu.
- Neden: Metin katmanında, sürüklerken seçimi pointer’ın yanında tutan parça eksikti. M079–080’de menünün görünmemesi yeniden üretilemedi: gerçek seçimde menü 8.13.1’de de açılıyor, o çekimde hata benim betiğimdeydi.
- Şimdi: Seçim tam bıraktığın yerde bitiyor. İlk sırada Açıkla, Çevir, Vurgula; sonra Chat, AI’a sor ve Daha fazla. Bu menü açılınca seçim görünür kalıyor. Uzun menü Okuma, Çalışma, Dışa aktar olarak gruplu. Komut paleti aynı işlevleri çağırıyor. Metni olmayan sayfada alan seçimi öneriliyor. Akıl yürütme ve Mekanizma artık Daha fazla’nın içinde.
- Dosyalar: pdfviewer.js, reader.js, ctxmenu.js, palette.js
- Test: B1.1–B1.5
- Sonuç: **düzeltildi ve geçti; “menü görünmüyor” kısmı: yeniden üretilemedi**
- Açık risk: —

### B2 · Topic (Tasarım tercihi)

- Önce: Telefonda ilk satır “fareyi basılı tut” ve Ctrl+V diyordu. Kitap açık değilken alan seçilemiyordu. Alan çizerken üst çubuğun yazısı seçilebiliyordu.
- Neden: Boş durum yalnızca masaüstüne göre yazılmıştı.
- Şimdi: “Kitaptan alan seç” ve “Görsel ekle” düğmeleri var; kitap açık değilse önce kitap soruluyor. İlk alandan sonra önizleme, sil, bir alan daha ekle ve Açıkla görünüyor. İki alan kendi sayfasıyla gönderiliyor.
- Dosyalar: snipstudio.js, main.js, reader.js, styles.css
- Test: B2.1–B2.4
- Sonuç: **düzeltildi ve geçti**
- Açık risk: —

### B3 · Kütüphane kartları (Görsel kusur + davranış hatası)

- Önce: Yan yana kartların menüleri 16,9 px farklı yükseklikteydi. Hiç okuma yapılmamışken “<1 dk” yazıyordu.
- Neden: Süre işlevi 0 saniyeyi de “<1 dk” olarak yazıyordu.
- Şimdi: Başlığa iki satır ayrıldı, durum ve menü alta hizalandı. Hiç okuma yoksa “Henüz okuma yok” yazıyor; boş çizgiler çıkmıyor.
- Dosyalar: library.js, stats.js, styles.css
- Test: B3.1–B3.3 (0, 1, 3, 100 kitap)
- Sonuç: **düzeltildi ve geçti (B3.3 son karta erişim: mevcut sürümde geçti)**
- Açık risk: —

### B4 · Vurguları tek tek açıklama (Davranış hatası)

- Önce: Hiç vurgu yokken Önceki ve Sonraki tıklanabiliyordu; Sonraki pencereyi kapatıyordu.
- Neden: Düğmeler kayıt sayısına bakmadan çiziliyordu.
- Şimdi: Sıfırda yalnızca “Kitaba dön ve metin seç” var. Tek kayıtta gezinme yok. Üç kayıtta uçlarda duruyor; açık kayıt silinince komşusuna geçiyor ve silme geri alınabiliyor.
- Dosyalar: explainwalk.js
- Test: B4.1–B4.3
- Sonuç: **düzeltildi ve geçti**
- Açık risk: —

### B5 · Basis convergence simülatörü (Davranış hatası (sayısal))

- Önce: **“4,5” yazınca değer 45 oluyordu**: taşıma %45, vadeli 6.273. Boş bırakılan kutu 0 sayılıyordu (spot 0, vadeli 0). τ’ya −1 yazılabiliyordu. Telefonda ders adı kelime kelime kırılıyordu.
- Neden: Sayı kutusu tarayıcının “number” türündeydi; ondalık virgülü atıyor, boşu 0’a çeviriyordu. Modelin kendisi doğruydu, sonuç tam sayıya yuvarlanarak gösteriliyordu.
- Şimdi: S=4000, %4, T=1 için F = 4.163,24 ve S−F = −163,24. T=0 için F = S, baz 0. Virgül ve nokta aynı okunuyor. Boş ya da geçersiz girişte uyarı çıkıyor, son geçerli değer kullanılıyor. Kutu, kaydırıcı, grafik ve açıklama tek sayıdan besleniyor. Ders adı kendi satırında.
- Dosyalar: sims/index.js, catalog.js, explain.js, sims.css
- Test: B5.1–B5.4, pages.test.js
- Sonuç: **düzeltildi ve geçti (B5.3 ortak durum: mevcut sürümde geçti)**
- Açık risk: Arayüz düzeltmesi bütün simülatörleri kapsıyor; sayısal test yalnızca Basis convergence için yazıldı.

### B6 · Klavye ve sınav (Davranış hatası)

- Önce: Sınav penceresindeki bir seçim kutusundayken S ve G tuşları arkadaki kitapta komut çalıştırıyordu. Şıkka çift dokununca bir soru atlanıyordu. Ok tuşlarıyla şık seçilemiyordu. Esc’in kapattığı katman pencereye göre değişiyordu.
- Neden: Otomatik ilerleme hangi soruya ait olduğunu bilmiyordu. Esc’i her pencere kendi başına dinliyordu.
- Şimdi: Yazarken ve pencerelerde tek tuşlar kitaba gitmiyor. Esc ve Android Geri aynı kuralla en üstteki katmanı kapatıyor, odak geri dönüyor. Sınavda oklar, 1–4 ve Enter ile tek yanıt kaydediliyor. Esc, yazışman silinmesin diye chat penceresini kapatmıyor.
- Dosyalar: layers.js, reader.js, exam.js
- Test: B6.1–B6.6
- Sonuç: **düzeltildi ve geçti (B6.5 doğru, yanlış, boş, okunamayan AI puanı ve B6.6 süre sonu: mevcut sürümde geçti)**
- Açık risk: —

## C · Çekim otomasyonu

- M001/012, F001/012: Doğru kitabın menüsü ve en az bir komut görünür
- M079/080: Boş olmayan gerçek seçim, ana menü, sonra ek komutlar
- M073/074, F034/035, T030/031: Yanıtın kendi kaydırması arttı, son paragraf ekranda
- F041/042, T048/049: “Full” uzun çekim demekti; ders sonundaki içerik ekranda
- T038/039: Son sorunun geri bildirimi ve kaynak bağlantısı ekranda
- T014/027: İki yoldan aynı sorgu, aynı sonuç (PDF 40), geri dönüş

## Testler

| Komut | Ne | Sonuç |
|---|---|---|
| `npm ci` | kurulum | geçti |
| `VITE_EDITION=tradermath npx vite build` | derleme | geçti |
| `npx vitest run` | birim testleri | 55 geçti |
| `npx playwright test` | uçtan uca testler, altı yerleşim | 255 geçti, 83 o yerleşime ait değil |
| `node tests/e2e/windows-app.mjs` | paketlenmiş Windows uygulaması | 9 kontrol geçti |
| `node tests/e2e/zoom-app.mjs` | uygulama içi yakınlaştırma %100, %125, %150 (Linux’ta aynı masaüstü kabuğu) | 12 kontrol geçti |
| `bash tests/e2e/android-app.sh` | APK, Android 14 emülatörü | kuruldu, açıldı, çalışır kaldı |
| `npx tsc --checkJs` | tür denetimi (projede TypeScript yok, deneme) | temiz değil: 8.13.1’de 716, 8.14.0’da 795 ileti |

## Denenmeyenler

- Gerçek Android klavyesi ve fiziksel katlama.
- Gerçek telefonda kullanım. Emülatörde yalnızca kurulum, açılış ve Geri tuşu denendi.
- Gerçek AI servisi: bütün yanıtlar sahte sağlayıcıdandı, ücretli istek yapılmadı.
- İki cihaz arasında eşitleme.
- Gerçek Windows ekran ölçeği. %125 ve %150, aynı piksel oranı taklit edilerek denendi.

## Açık kalan

- Simülatörün etiketleri (Spot, Net carry, Time to delivery) Türkçe arayüzde de İngilizce. Derslerin dili İngilizce olduğu için dokunmadım.
- APK test imzalı. Eski Marginalia Trader farklı bir imzayla kuruluysa Android üstüne kurmaz; önce onu kaldırmak gerekir ve bu, telefondaki notları siler. Önce yedek al.
