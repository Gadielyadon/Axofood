'use strict';
// Impresión en la impresora del servidor (térmica de 58/80 mm).
// Un solo lugar para comandas, facturas y la prueba de impresión.
// Los datos (archivo, impresora, tamaños) viajan por variables de entorno / argumentos separados,
// nunca dentro del texto del comando: así ningún nombre de impresora puede ejecutar comandos.
const { execFile } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// Script fijo de PowerShell: fija el tamaño del rollo (sin esto sale microscópico en papel de 80 mm).
const PS_SCRIPT = [
    'Add-Type -AssemblyName System.Drawing',
    '$lineas = [System.IO.File]::ReadAllLines($env:AXO_ARCHIVO, [System.Text.Encoding]::UTF8)',
    '$script:i = 0',
    '$pd = New-Object System.Drawing.Printing.PrintDocument',
    'if ($env:AXO_IMPRESORA) { $pd.PrinterSettings.PrinterName = $env:AXO_IMPRESORA }',
    '$ancho = [int][math]::Round([double]$env:AXO_ANCHO_MM * 100 / 25.4)',
    '$pd.DefaultPageSettings.PaperSize = New-Object System.Drawing.Printing.PaperSize("ThermalTicket", $ancho, 2000)',
    '$pd.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(10, 10, 10, 0)',
    '$estilo = if ($env:AXO_NEGRITA -eq "1") { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }',
    '$fuente = New-Object System.Drawing.Font("Courier New", [single]$env:AXO_PT, $estilo)',
    '$pd.add_PrintPage({',
    '    param($s, $e)',
    '    $y = [single]0',
    '    $alto = [single]$fuente.GetHeight($e.Graphics)',
    '    while ($script:i -lt $lineas.Length) {',
    '        $e.Graphics.DrawString($lineas[$script:i], $fuente, [System.Drawing.Brushes]::Black, [single]0, $y)',
    '        $y += $alto',
    '        $script:i++',
    '        if (($y + $alto) -gt [single]$e.MarginBounds.Height) { $e.HasMorePages = ($script:i -lt $lineas.Length); break }',
    '    }',
    '})',
    '$pd.Print()',
    '$fuente.Dispose()',
    '$pd.Dispose()',
].join('\r\n');
const PS_ENCODED = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');

const ejecutar = (cmd, args, env) => new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 25000, windowsHide: true, env: { ...process.env, ...env } }, (err, stdout, stderr) => {
        if (err) return reject(new Error(String(stderr || err.message)));
        resolve(stdout);
    });
});

// tipo: 'comanda' (más grande y en negrita, para la cocina) | 'factura'
async function imprimirTexto({ texto, impresora, anchoMm = 80, fontSize = 1, copias = 1, tipo = 'factura' }) {
    const archivo = path.join(os.tmpdir(), `axofood-${crypto.randomBytes(8).toString('hex')}.txt`);
    // BOM UTF-8 para que .NET lea bien los acentos
    await fs.writeFile(archivo, Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(String(texto || ''), 'utf8')]));
    const n = Math.min(10, Math.max(1, Number(copias) || 1));
    const nombre = String(impresora || '').trim();
    try {
        if (process.platform === 'win32') {
            const grande = Number(fontSize) === 2;
            const env = {
                AXO_ARCHIVO: archivo,
                AXO_IMPRESORA: nombre,
                AXO_ANCHO_MM: String(Number(anchoMm) || 80),
                AXO_NEGRITA: tipo === 'comanda' ? '1' : '0',
                AXO_PT: tipo === 'comanda' ? (grande ? '12' : '10') : (grande ? '10' : '8.5'),
            };
            for (let i = 0; i < n; i++) {
                await ejecutar('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', PS_ENCODED], env);
            }
        } else {
            const args = nombre ? ['-d', nombre] : [];
            await ejecutar('lp', [...args, '-n', String(n), archivo]);   // CUPS (Linux / macOS)
        }
    } finally {
        fs.unlink(archivo).catch(() => {});
    }
}

// Lista de impresoras instaladas (para el selector de Configuración)
async function listarImpresoras() {
    try {
        if (process.platform === 'win32') {
            const out = await ejecutar('powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Printer | Select-Object -ExpandProperty Name'], {});
            return [...new Set(out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))];
        }
        const out = await ejecutar('lpstat', ['-e'], {});
        return [...new Set(out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))];
    } catch (_) {
        return [];
    }
}

module.exports = { imprimirTexto, listarImpresoras };
