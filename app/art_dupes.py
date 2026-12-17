"""2특성 그림 중 1특성 그림과 똑같은 파일 찾기 · 빼기 (앱 · 사이트 빌드용, 원본 assets/는 그대로 둠)

lumencalc.html 의 VARIANTS(예: wolf → wolf2)를 읽어, assets/characters 의 wolf2_xxx 가 wolf_xxx 와 바이트까지 같으면
빌드 결과에서 뺌. 앱은 2특성 그림이 없으면 1특성 그림을 쓰므로 화면은 같고 용량만 줄어듦.
  python app/art_dupes.py <characters 폴더>   → 그 폴더에서 지움 (app/www 처럼 복사본에만 씀)
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def variants():
    s = (ROOT / 'lumencalc.html').read_text(encoding='utf-8')
    m = re.search(r'const VARIANTS = \{([^}]*)\}', s)
    return dict(re.findall(r"(\w+):\s*'(\w+)'", m.group(1))) if m else {}


def dupes(chars: Path):
    """chars 폴더에서 1특성과 같은 2특성 파일 이름들"""
    out = set()
    for base, var in variants().items():
        for f in chars.glob(f'{var}_*'):
            b = chars / (base + f.name[len(var):])
            if b.is_file() and b.read_bytes() == f.read_bytes():
                out.add(f.name)
    return out


if __name__ == '__main__':
    d = Path(sys.argv[1])
    names = dupes(d)
    for n in names:
        (d / n).unlink()
    print(f'art_dupes: {len(names)} files same as 1st removed from {d}')
