import { FolderOpen } from 'lucide-react'

export function OutputFolderPicker({ value, onChange }: { value: string; onChange: (dir: string) => void }) {
  const choose = async () => { const [dir] = await window.cuebind.files.pick('output'); if (dir) onChange(dir) }
  return (
    <div className="folder-picker">
      <button className="btn" onClick={choose}><FolderOpen size={16} /> {value ? 'Change folder' : 'Choose folder'}</button>
      <span className={value ? 'mono' : 'muted'} title={value}>{value || 'Where should the new files go?'}</span>
    </div>
  )
}
