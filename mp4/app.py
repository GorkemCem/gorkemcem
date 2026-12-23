from pathlib import Path
from urllib.parse import urlparse
import tempfile

from flask import Flask, render_template_string, request, send_file
from yt_dlp import YoutubeDL

app = Flask(__name__)

PAGE = """<!doctype html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>YouTube MP4 İndirici</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f6fb;color:#182033;font:16px system-ui, sans-serif}
main{width:min(520px,calc(100% - 32px));padding:34px;background:#fff;border-radius:18px;box-shadow:0 12px 40px #17223b14}
h1{margin:0 0 8px;font-size:27px}p{color:#667085;line-height:1.5;margin:0 0 24px}label{display:block;font-weight:650;margin-bottom:8px}
input{width:100%;padding:14px;border:1px solid #d5d9e2;border-radius:10px;font-size:15px}button{width:100%;margin-top:14px;border:0;border-radius:10px;padding:14px;background:#e11d48;color:white;font-size:16px;font-weight:700;cursor:pointer}button:hover{background:#be123c}
.msg{margin-top:18px;padding:12px;border-radius:9px;background:#fff1f2;color:#9f1239}.note{font-size:13px;margin:18px 0 0}
</style></head><body><main><h1>YouTube MP4 İndirici</h1><p>Video veya Shorts bağlantısını yapıştır, MP4 dosyanı indir.</p>
<form method="post"><label for="url">YouTube bağlantısı</label><input id="url" name="url" type="url" placeholder="https://www.youtube.com/watch?v=..." value="{{ url }}" required><button>MP4 indir</button></form>
{% if error %}<div class="msg">{{ error }}</div>{% endif %}<p class="note">Yalnızca indirme hakkına sahip olduğun içerikler için kullan.</p></main></body></html>"""


def is_youtube_url(value: str) -> bool:
    try:
        host = (urlparse(value).hostname or "").lower().removeprefix("www.")
        return host in {"youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"} or host.endswith(".youtube.com")
    except ValueError:
        return False


@app.route("/", methods=["GET", "POST"])
def index():
    url = request.form.get("url", "").strip()
    if request.method == "GET":
        return render_template_string(PAGE, url="", error="")
    if not is_youtube_url(url):
        return render_template_string(PAGE, url=url, error="Geçerli bir YouTube veya Shorts bağlantısı gir."), 400

    temp = tempfile.TemporaryDirectory(prefix="yt-mp4-")
    options = {
        "format": "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/best",
        "merge_output_format": "mp4",
        "outtmpl": str(Path(temp.name) / "%(title).120s.%(ext)s"),
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
    }
    try:
        with YoutubeDL(options) as ydl:
            info = ydl.extract_info(url, download=True)
            file_path = Path(ydl.prepare_filename(info))
            if not file_path.exists():
                file_path = file_path.with_suffix(".mp4")
        if not file_path.exists():
            raise RuntimeError("İndirilen MP4 dosyası bulunamadı. FFmpeg kurulu olmalı.")
        response = send_file(file_path, as_attachment=True, download_name=file_path.name, mimetype="video/mp4")
        response.call_on_close(temp.cleanup)
        return response
    except Exception as exc:
        temp.cleanup()
        message = str(exc)
        if "ffmpeg" in message.lower():
            message = "MP4 birleştirmek için FFmpeg gerekiyor. Kurup tekrar dene."
        else:
            message = "İndirilemedi. Bağlantıyı kontrol et veya daha sonra tekrar dene."
        return render_template_string(PAGE, url=url, error=message), 400


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
