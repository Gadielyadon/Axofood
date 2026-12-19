"""Vuelve a armar public/fonts/iconos.woff2 y public/css/iconos.css con los íconos que usa el sistema.
Solo hace falta si se agrega un ícono nuevo de Bootstrap Icons en alguna pantalla (npm test avisa si falta alguno).
    pip install fonttools brotli
    python scripts/iconos.py
"""
import glob, os, re, subprocess, sys
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
fuente = os.path.join(R, 'node_modules', 'bootstrap-icons', 'font')
codigos = dict(re.findall(r'\.(bi-[\w-]+)::before \{ content: "\\([0-9a-f]+)"; \}', open(os.path.join(fuente, 'bootstrap-icons.css')).read()))
texto = ''.join(open(f, encoding='utf8').read() for p in ('views/**/*.ejs', 'public/js/*.js', 'lib/*.js', 'routes/*.js') for f in glob.glob(os.path.join(R, p), recursive=True))
usados = sorted(x for x in set(re.findall(r'\bbi-[a-z0-9-]+', texto)) if x in codigos)
subprocess.run([sys.executable, '-m', 'fontTools.subset', os.path.join(fuente, 'fonts', 'bootstrap-icons.woff2'), '--unicodes=' + ','.join('U+' + codigos[x] for x in usados),
                '--flavor=woff2', '--output-file=' + os.path.join(R, 'public', 'fonts', 'iconos.woff2')], check=True)
css = os.path.join(R, 'public', 'css', 'iconos.css')
cabeza = [l for l in open(css, encoding='utf8').read().split('\n') if l and not l.startswith('.bi-')]
open(css, 'w', encoding='utf8').write('\n'.join(cabeza + ['.%s::before{content:"\\%s"}' % (x, codigos[x]) for x in usados]) + '\n')
print(len(usados), 'íconos')
