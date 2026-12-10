import { join } from 'node:path';
import { execute } from '../media/process.ts';
// Fixed PowerShell scripts, never interpolated file paths or user input.
// Only the native file chooser is visible; the helper console stays hidden.
export async function chooseFile(save = false): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  const common = 'Add-Type -AssemblyName System.Windows.Forms; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); ';
  const script = save
    ? "$d = New-Object System.Windows.Forms.SaveFileDialog; $d.Title = 'Export SPLICE video'; $d.Filter = 'MP4 video (*.mp4)|*.mp4'; $d.DefaultExt = 'mp4'; $d.AddExtension = $true; $d.FileName = 'export.mp4'; $d.OverwritePrompt = $false; "
    : "$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = 'Import media into SPLICE'; $d.Filter = 'Media and captions|*.mp4;*.mov;*.mkv;*.webm;*.avi;*.wav;*.mp3;*.m4a;*.flac;*.png;*.jpg;*.jpeg;*.srt|All files (*.*)|*.*'; $d.CheckFileExists = $true; ";
  const executable = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = await execute(executable, ['-NoProfile', '-STA', '-Command', common + script + "try { if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Write($d.FileName) } } finally { $d.Dispose() }"]);
  return result.stdout.toString('utf8').trim() || null;
}
