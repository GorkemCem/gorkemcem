# YouTube MP4 İndirici

YouTube video ve Shorts bağlantısını MP4 olarak indiren basit web uygulaması.

## Render ile yayınlama

Depo ana dizinindeki `render.yaml`, Render için Docker servisi tanımlar. Render'da **New > Blueprint** seçip `GorkemCem/gorkemcem` deposunu bağla; `render.yaml` üzerinden servisi oluştur. Dağıtım tamamlanınca Render bir `onrender.com` adresi verir.

## Yerelde çalıştırma

Python 3.10+ ve FFmpeg kurulu olmalı:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r mp4/requirements.txt
python mp4/app.py
```

Sonra http://127.0.0.1:5000 adresini aç. Yalnızca indirme hakkına sahip olduğun içerikler için kullan.
