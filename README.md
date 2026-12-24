<img src="src-tauri/icons/128x128@2x.png" width="96" alt="rcode">

# rcode

Claude Code, Codex, Antigravity ve GitHub Copilot'u tek pencerede çalıştıran masaüstü uygulaması. Ajanların kendi komut satırı araçlarını ve kendi girişlerini kullanır; API anahtarı istemez.

## Neler yapar
- Ajan seçince o ajanın kendi modelleri ve düşünme düzeyleri gelir. Liste ajandan canlı alınır.
- Aynı sohbette ajan değiştirilebilir. Yeni ajan, görmediği konuşmayı ve değişen dosyaları devir olarak alır.
- Bir ajan kotaya takılınca "… ile sürdür" düğmeleri çıkar.
- `revo` ile çalışır: projeler `~/.revo667/registry.json` dosyasından gelir, worktree'ler `revo wt` ile açılır, devir notları `revo667.md` dosyasından okunur ve `revo devret` ile yazılır.
- Birden fazla sohbet aynı anda çalışabilir. Ajan çalışırken yazılan mesajlar sıraya girer.
- Commit ve push yapan bir düğme yoktur.
- Her adım yaptığı işin adıyla görünür: Reading, Searching, Editing, Testing, Building. O anki iş sohbetin altında canlı yazar.
- Ajan seçilince yeni sürümü aranır ve varsa kurulur (`claude update`, `codex update`, `agy update`, `copilot update`). Birden fazla kopya kuruluysa rcode'un kullandığı güncellenir. O ajan çalışıyorsa bitmesi beklenir. Ayarlardan kapatılabilir.
- `/plugin` ve `/mcp` sohbetten çalışır: `/plugin install superpowers@claude-plugins-official` gibi. Yeni eklenti bir sonraki mesajda yüklenir.

Arayüz İngilizcedir. Sesli mod Türkçe dinler ve konuşur, devir notlarının başlıkları `revo` biçimi gereği Türkçe kalır.

## Modlar

Üstteki AI, Terminal, IDE düğmeleri ya da ⌥⌘1, ⌥⌘2, ⌥⌘3 ile geçilir. Geçiş hiçbir işi durdurmaz: ajanlar, terminaldeki işlemler ve açık dosyalar arka planda sürer. Arka planda iş varsa düğmenin altında bir çizgi akar.

- **AI:** Ajan sohbetleri.
- **Terminal:** Gerçek kabuk, proje başına istenen sayıda. Renk, yazı tipi, boyut, imleç, kabuk ve geçmiş uzunluğu ayarlardan değişir. "Ask AI" seçili metni ya da son 80 satırı sohbete taşır.
- **IDE:** Dosya ağacı, sekmeler, düzenleyici, dosya bulucu ve proje içi arama. Dosya diskte değişirse kaydederken üzerine yazılmaz, sorulur. Kaydedilmemiş yazı uygulama kapansa da durur.

### Eklentiler

⇧⌘X açar. Bunlar rcode'un kendi eklentileridir, VS Code eklentileri çalışmaz. Liste `src/catalog.ts` dosyasındadır.

- **Diller:** Tamamlama, hata gösterme, tanıma gitme ve yeniden adlandırma. Dil sunucuları `npm`, `brew`, `rustup`, `go` ya da `dotnet` ile kurulur; npm ile gelenler uygulamanın kendi klasöründe durur. Renklendirme için kurulum gerekmez.
- **Araçlar:** Prettier, ESLint, Ruff, Emmet, Markdown önizleme, satır geçmişi.
- **Düzenleyici:** Vim ve Emacs tuşları, minimap, satır içi hatalar, otomatik kayıt ve temalar.

## Dosya ekleme

Mesaja dosya, klasör ve görsel eklenir: ⌘U ya da ataç düğmesi, pencereye sürükleyip bırakma, yapıştırma. Dört ajanda da çalışır.

- Görseller ajana doğrudan gönderilir. 2000 pikselden büyükse küçültülür, HEIC ve TIFF gibi türler çevrilir; asıl dosya değişmez.
- Diğer dosyaların yolu gönderilir, ajan dosyayı yerinden okur. Eklenen dosyayı okumak için izin sorulmaz, değiştirmek için sorulur.
- Yapıştırılan ve çevrilen dosyaların kopyası `attachments` klasöründe durur. Hiçbir sohbette kullanılmayanlar açılışta silinir.

## Ses

⌘⇧S ya da mesaj kutusundaki mikrofon sesli modu açar. Söylediklerin yazıya dökülüp seçili ajana gider, yanıtı cümle cümle okunur. Tüm ajanlarla aynı şekilde çalışır.

- Ajan konuşurken konuşmaya başlarsan susar. "Sus" sesi, "durdur" ajanın işini keser. "Antigravity'ye geç" gibi söyleyerek ajan değiştirilir.
- İzin isteği yalnızca "izin ver" ya da "onaylıyorum" denince, tek seferlik onaylanır.
- Mikrofon ayarlardan seçilir. Yankı engelleme açılamazsa ajan konuşurken dinleme durur, araya girmek için Esc kullanılır.
- Tanıma ve seslendirme Mac'in içinde yapılır (macOS 26 ve üstü). Kaynağı `src-tauri/voice/main.swift`.

## Discord

Discord açıkken profilde rcode görünür. Bulunulan mod yazar (Workspace, terminal, editör), IDE'de düzenlenen dil de eklenir. Ajanlarla ilgili hiçbir şey gönderilmez. Proje adı ayarlardan açılmadıkça gönderilmez, dosya adı ve mesaj hiç gönderilmez. Tamamı da ayarlardan kapatılır. Uygulama kimliği `src/presence.ts` dosyasındadır.

## Kullanım

⌘, ayarları açar. Kota yüzdeleri doğrudan ajanlardan okunur ve yalnızca bu ekran açılınca istenir.

## Hareketler

- **Açılış:** RISE menü videosu yalnızca noktalarla oynar. Herhangi bir tuş ya da tıklama geçer. Kaynağı değiştirmek için `node scripts/intro.mjs <video> src/assets/intro.bin` (ffmpeg gerekir).
- **Sohbet yağmuru:** Ajan çalışırken hızlanır, izin beklerken havada donar, 45 saniye dokunulmazsa diner.
- **Ajan yazısı:** Yeni gelen kelimeler noktalardan birleşir. Eski mesajlarda çalışmaz.

macOS'ta "Hareketi azalt" açıksa hepsi kapalıdır.

## Kısayollar
| Tuş | İş |
|---|---|
| ⌥⌘1 – ⌥⌘3 | AI, Terminal, IDE |
| ⌘1 – ⌘4 | Ajan seç; Terminal ve IDE'de sekme seç |
| ⌘N | Yeni sohbet, terminal ya da dosya |
| ⌘W | Terminali ya da dosyayı kapat |
| ⌘S | Kaydet |
| ⌘P | Dosyaya git |
| ⇧⌘F | Projede ara |
| ⇧⌘X | Eklentiler |
| ⇧⌘[ ve ⇧⌘] | Önceki, sonraki sekme |
| F2, F12, ⇧F12 | Yeniden adlandır, tanıma git, kullanımları bul |
| ⌘. | Durdur |
| ⌘U | Dosya ekle |
| ⌘⇧S | Sesli konuş |
| ⌘, | Ayarlar ve kullanım |
| ⌘J | Değişiklikler ve devir |
| ⌘B | Kenar çubuğu |
| ⌘⇧L | Siyah / beyaz |

## Geliştirme
```sh
npm install
npm test
npm run tauri dev
npm run app
```
`npm run dev` arayüzü tarayıcıda sahte ajanlarla açar. Gerçek bir ajanı arayüz olmadan denemek için `scripts/live.ts` kullanılır.

## Yapı
- `src-tauri/src`: süreçler, git, revo ve kayıt
- `src/agents`: ajan protokolleri (Claude stream-json, Codex app-server, Antigravity ve Copilot için ACP)
- `src/engine.ts`: sohbet akışı, kuyruk, ajan devri
- `src/editor`: düzenleyici, dil sunucuları, hata listesi
- `src/ui/screen.ts`: terminal ekranı
- `scripts/icon.mjs`: uygulama simgesi (`node scripts/icon.mjs src-tauri/icons/source.png`)
- `src/ui/engraving.ts`: çizgi motoru; iş yokken kare çizmez

Sohbetler ve ayarlar `~/Library/Application Support/com.revo667.rcode` altında durur.
