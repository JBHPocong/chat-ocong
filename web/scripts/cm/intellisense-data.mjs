export const BUILTIN_SIGNATURES = {
  // JavaScript / TypeScript / Web APIs
  'console.log': {
    label: 'console.log(...data: any[]): void',
    params: ['...data: any[]'],
    doc: 'Mencetak pesan atau nilai debug ke console.'
  },
  'console.error': {
    label: 'console.error(...data: any[]): void',
    params: ['...data: any[]'],
    doc: 'Mencetak pesan error ke console.'
  },
  'console.warn': {
    label: 'console.warn(...data: any[]): void',
    params: ['...data: any[]'],
    doc: 'Mencetak peringatan ke console.'
  },
  fetch: {
    label: 'fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>',
    params: ['input: RequestInfo | URL', 'init?: RequestInit'],
    doc: 'Melakukan HTTP request asynchronous dan mengembalikan Promise Response.'
  },
  setTimeout: {
    label: 'setTimeout(handler: Function, timeout?: number, ...args: any[]): number',
    params: ['handler: Function', 'timeout?: number', '...args: any[]'],
    doc: 'Menjalankan fungsi sekali setelah jeda milidetik tertentu.'
  },
  setInterval: {
    label: 'setInterval(handler: Function, timeout?: number, ...args: any[]): number',
    params: ['handler: Function', 'timeout?: number', '...args: any[]'],
    doc: 'Menjalankan fungsi berulang setiap interval milidetik.'
  },
  requestAnimationFrame: {
    label: 'requestAnimationFrame(callback: FrameRequestCallback): number',
    params: ['callback: FrameRequestCallback'],
    doc: 'Menjadwalkan pembaruan animasi sebelum repaint browser berikutnya.'
  },
  addEventListener: {
    label: 'addEventListener(type: string, listener: EventListener, options?: boolean | AddEventListenerOptions): void',
    params: ['type: string', 'listener: EventListener', 'options?: boolean | AddEventListenerOptions'],
    doc: 'Mendaftarkan event handler pada target DOM atau Window.'
  },
  'document.querySelector': {
    label: 'document.querySelector(selectors: string): Element | null',
    params: ['selectors: string'],
    doc: 'Mengembalikan elemen DOM pertama yang cocok dengan CSS selector.'
  },
  'document.querySelectorAll': {
    label: 'document.querySelectorAll(selectors: string): NodeListOf<Element>',
    params: ['selectors: string'],
    doc: 'Mengembalikan seluruh elemen DOM yang cocok dengan CSS selector.'
  },
  'document.getElementById': {
    label: 'document.getElementById(elementId: string): HTMLElement | null',
    params: ['elementId: string'],
    doc: 'Mengambil elemen DOM berdasarkan atribut id.'
  },
  'document.createElement': {
    label: 'document.createElement(tagName: string, options?: ElementCreationOptions): HTMLElement',
    params: ['tagName: string', 'options?: ElementCreationOptions'],
    doc: 'Membuat elemen HTML baru di DOM.'
  },
  'JSON.stringify': {
    label: 'JSON.stringify(value: any, replacer?: Function | any[], space?: string | number): string',
    params: ['value: any', 'replacer?: Function | any[]', 'space?: string | number'],
    doc: 'Mengonversi nilai JavaScript menjadi string JSON.'
  },
  'JSON.parse': {
    label: 'JSON.parse(text: string, reviver?: Function): any',
    params: ['text: string', 'reviver?: Function'],
    doc: 'Mem-parsing string JSON menjadi objek/nilai JavaScript.'
  },
  'localStorage.getItem': {
    label: 'localStorage.getItem(key: string): string | null',
    params: ['key: string'],
    doc: 'Mengambil nilai tersimpan di localStorage berdasarkan key.'
  },
  'localStorage.setItem': {
    label: 'localStorage.setItem(key: string, value: string): void',
    params: ['key: string', 'value: string'],
    doc: 'Menyimpan pasangan key-value ke localStorage.'
  },
  'Object.keys': {
    label: 'Object.keys(o: object): string[]',
    params: ['o: object'],
    doc: 'Mengembalikan array nama properti enumerable milik objek.'
  },
  'Object.entries': {
    label: 'Object.entries(o: object): [string, any][]',
    params: ['o: object'],
    doc: 'Mengembalikan array pasangan [key, value] dari objek.'
  },
  'Array.from': {
    label: 'Array.from(iterable: Iterable | ArrayLike, mapfn?: Function): any[]',
    params: ['iterable: Iterable | ArrayLike', 'mapfn?: Function'],
    doc: 'Membuat array baru dari objek iterable atau array-like.'
  },
  'Promise.all': {
    label: 'Promise.all(values: Iterable<Promise>): Promise<any[]>',
    params: ['values: Iterable<Promise>'],
    doc: 'Menunggu semua promise selesai atau reject jika salah satu gagal.'
  },
  'URLSearchParams': {
    label: 'new URLSearchParams(init?: string | Record<string, string>)',
    params: ['init?: string | Record<string, string>'],
    doc: 'Membaca dan menyusun query parameter URL secara aman.'
  },
  map: {
    label: 'array.map(callbackFn: (value, index, array) => U, thisArg?: any): U[]',
    params: ['callbackFn: (value, index, array) => U', 'thisArg?: any'],
    doc: 'Membuat array baru dari hasil pemanggilan callback pada tiap elemen.'
  },
  filter: {
    label: 'array.filter(predicate: (value, index, array) => boolean, thisArg?: any): T[]',
    params: ['predicate: (value, index, array) => boolean', 'thisArg?: any'],
    doc: 'Menyaring elemen array yang lolos kondisi predicate.'
  },
  reduce: {
    label: 'array.reduce(callbackFn: (acc, cur, index, array) => U, initialValue?: U): U',
    params: ['callbackFn: (acc, cur, index, array) => U', 'initialValue?: U'],
    doc: 'Mereduksi seluruh elemen array menjadi satu nilai akhir.'
  },
  slice: {
    label: 'slice(start?: number, end?: number)',
    params: ['start?: number', 'end?: number'],
    doc: 'Mengambil potongan array atau string tanpa mengubah sumber asli.'
  },
  splice: {
    label: 'array.splice(start: number, deleteCount?: number, ...items: T[]): T[]',
    params: ['start: number', 'deleteCount?: number', '...items: T[]'],
    doc: 'Menghapus atau menyisipkan elemen langsung di dalam array.'
  },
  // Python
  print: {
    label: 'print(*values: object, sep=" ", end="\\n", file=sys.stdout, flush=False)',
    params: ['*values: object', 'sep=" "', 'end="\\n"', 'file=sys.stdout', 'flush=False'],
    doc: 'Mencetak objek ke output standar.'
  },
  len: {
    label: 'len(obj: Sized) -> int',
    params: ['obj: Sized'],
    doc: 'Mengembalikan jumlah item pada string, list, dict, atau koleksi.'
  },
  range: {
    label: 'range(start: int, stop?: int, step?: int)',
    params: ['start: int', 'stop?: int', 'step?: int'],
    doc: 'Menghasilkan urutan angka integer untuk iterasi.'
  },
  open: {
    label: 'open(file, mode="r", encoding=None)',
    params: ['file', 'mode="r"', 'encoding=None'],
    doc: 'Membuka file dan mengembalikan file object.'
  },
  // PHP
  str_replace: {
    label: 'str_replace(search, replace, subject, &$count = null): string|array',
    params: ['search', 'replace', 'subject', '&$count = null'],
    doc: 'Mengganti seluruh kemunculan string target dengan string pengganti.'
  },
  htmlspecialchars: {
    label: 'htmlspecialchars(string $string, int $flags = ENT_QUOTES, ?string $encoding = null): string',
    params: ['string $string', 'int $flags = ENT_QUOTES', '?string $encoding = null'],
    doc: 'Meng-escape karakter khusus HTML untuk mencegah XSS.'
  },
  json_encode: {
    label: 'json_encode(value, flags = 0, depth = 512): string|false',
    params: ['value', 'flags = 0', 'depth = 512'],
    doc: 'Mengonversi nilai PHP menjadi string JSON.'
  },
  json_decode: {
    label: 'json_decode(string $json, ?bool $associative = null): mixed',
    params: ['string $json', '?bool $associative = null'],
    doc: 'Mengurai string JSON menjadi array atau objek PHP.'
  },
  explode: {
    label: 'explode(string $separator, string $string, int $limit = PHP_INT_MAX): array',
    params: ['string $separator', 'string $string', 'int $limit = PHP_INT_MAX'],
    doc: 'Memecah string menjadi array berdasarkan delimiter.'
  },
  implode: {
    label: 'implode(string $separator, array $array): string',
    params: ['string $separator', 'array $array'],
    doc: 'Menggabungkan elemen array menjadi satu string.'
  },
  header: {
    label: 'header(string $header, bool $replace = true, int $response_code = 0): void',
    params: ['string $header', 'bool $replace = true', 'int $response_code = 0'],
    doc: 'Mengirim raw HTTP response header sebelum output dikirim.'
  },
  preg_match: {
    label: 'preg_match(string $pattern, string $subject, array &$matches = null): int|false',
    params: ['string $pattern', 'string $subject', 'array &$matches = null'],
    doc: 'Mencocokkan ekspresi reguler (PCRE) terhadap string.'
  },
  // Go
  'fmt.Printf': {
    label: 'fmt.Printf(format string, a ...any) (n int, err error)',
    params: ['format string', 'a ...any'],
    doc: 'Memformat dan mencetak output sesuai format specifier.'
  },
  'fmt.Println': {
    label: 'fmt.Println(a ...any) (n int, err error)',
    params: ['a ...any'],
    doc: 'Mencetak argumen dipisah spasi dan diakhiri newline.'
  },
  'http.HandleFunc': {
    label: 'http.HandleFunc(pattern string, handler func(ResponseWriter, *Request))',
    params: ['pattern string', 'handler func(ResponseWriter, *Request)'],
    doc: 'Mendaftarkan handler HTTP route pada DefaultServeMux.'
  }
};

export const CSS_PROPERTIES = {
  display: { values: ['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'none', 'contents'], doc: 'Mengatur jenis box layout luar & dalam elemen.' },
  position: { values: ['static', 'relative', 'absolute', 'fixed', 'sticky'], doc: 'Menentukan metode penempatan elemen dalam dokumen.' },
  top: { values: ['0', '50%', '100%', 'auto'], doc: 'Jarak offset dari tepi atas container positioned.' },
  right: { values: ['0', '50%', '100%', 'auto'], doc: 'Jarak offset dari tepi kanan container positioned.' },
  bottom: { values: ['0', '50%', '100%', 'auto'], doc: 'Jarak offset dari tepi bawah container positioned.' },
  left: { values: ['0', '50%', '100%', 'auto'], doc: 'Jarak offset dari tepi kiri container positioned.' },
  inset: { values: ['0', 'auto'], doc: 'Shorthand untuk top, right, bottom, dan left.' },
  'z-index': { values: ['0', '1', '10', '50', '100', '999', 'auto'], doc: 'Urutan tumpukan (stacking order) elemen positioned.' },
  'flex-direction': { values: ['row', 'row-reverse', 'column', 'column-reverse'], doc: 'Menentukan arah sumbu utama container Flexbox.' },
  'flex-wrap': { values: ['nowrap', 'wrap', 'wrap-reverse'], doc: 'Mengizinkan flex item membungkus ke baris baru.' },
  'justify-content': { values: ['flex-start', 'flex-end', 'center', 'space-between', 'space-around', 'space-evenly', 'stretch'], doc: 'Perataan item sepanjang sumbu utama Flex/Grid.' },
  'align-items': { values: ['stretch', 'flex-start', 'flex-end', 'center', 'baseline'], doc: 'Perataan item sepanjang sumbu silang Flex/Grid.' },
  'align-content': { values: ['stretch', 'flex-start', 'flex-end', 'center', 'space-between', 'space-around'], doc: 'Perataan baris flex/grid saat ruang ekstra tersedia.' },
  'align-self': { values: ['auto', 'stretch', 'flex-start', 'flex-end', 'center', 'baseline'], doc: 'Menimpa align-items untuk item Flex/Grid tertentu.' },
  flex: { values: ['1', '0 1 auto', '1 1 0%', 'none'], doc: 'Shorthand untuk flex-grow, flex-shrink, dan flex-basis.' },
  'flex-grow': { values: ['0', '1', '2'], doc: 'Faktor pertumbuhan relatif item flex terhadap ruang kosong.' },
  'flex-shrink': { values: ['0', '1'], doc: 'Faktor penyusutan item flex saat ruang sempit.' },
  'grid-template-columns': { values: ['repeat(3, 1fr)', 'repeat(auto-fit, minmax(220px, 1fr))', '1fr 1fr', 'auto 1fr', 'none'], doc: 'Mendefinisikan ukuran dan jumlah kolom CSS Grid.' },
  'grid-template-rows': { values: ['auto', '1fr', 'auto 1fr auto', 'minmax(0, 1fr)'], doc: 'Mendefinisikan ukuran baris pada CSS Grid.' },
  gap: { values: ['4px', '8px', '12px', '16px', '24px', '1rem'], doc: 'Jarak antar baris dan kolom pada Flex atau Grid.' },
  'row-gap': { values: ['8px', '12px', '16px', '1rem'], doc: 'Jarak vertikal antar baris pada Flex/Grid.' },
  'column-gap': { values: ['8px', '12px', '16px', '1rem'], doc: 'Jarak horizontal antar kolom pada Flex/Grid.' },
  width: { values: ['100%', 'auto', 'fit-content', 'max-content', 'min-content', '100vw'], doc: 'Lebar area konten atau border-box elemen.' },
  height: { values: ['100%', 'auto', '100vh', '100dvh', 'fit-content'], doc: 'Tinggi elemen.' },
  'min-width': { values: ['0', '100%', 'auto', 'max-content'], doc: 'Lebar minimum elemen.' },
  'max-width': { values: ['100%', '480px', '720px', '1200px', 'none'], doc: 'Lebar maksimum elemen.' },
  'min-height': { values: ['0', '100%', '100vh', '100dvh'], doc: 'Tinggi minimum elemen.' },
  'max-height': { values: ['100%', '90vh', 'none'], doc: 'Tinggi maksimum elemen.' },
  'box-sizing': { values: ['border-box', 'content-box'], doc: 'Menghitung padding & border di dalam width/height (border-box).' },
  margin: { values: ['0', '0 auto', '8px', '16px', 'auto'], doc: 'Ruang luar di sekeliling batas elemen.' },
  'margin-top': { values: ['0', '8px', '16px', 'auto'], doc: 'Margin sisi atas elemen.' },
  'margin-bottom': { values: ['0', '8px', '16px', 'auto'], doc: 'Margin sisi bawah elemen.' },
  padding: { values: ['0', '8px', '12px', '16px', '8px 16px', '1rem'], doc: 'Ruang dalam antara konten dan border elemen.' },
  'padding-inline': { values: ['8px', '12px', '16px', '1rem'], doc: 'Padding kiri dan kanan (logical inline).' },
  'padding-block': { values: ['8px', '12px', '16px', '1rem'], doc: 'Padding atas dan bawah (logical block).' },
  color: { values: ['inherit', 'currentColor', '#111827', '#ffffff', 'var(--text-primary)'], doc: 'Warna teks dan dekorasi foreground elemen.' },
  background: { values: ['transparent', 'none', '#ffffff', 'linear-gradient(135deg, #6366f1, #3b82f6)'], doc: 'Shorthand warna, gradien, atau gambar latar belakang.' },
  'background-color': { values: ['transparent', '#ffffff', '#0f172a', 'rgba(0, 0, 0, 0.5)'], doc: 'Warna solid latar belakang elemen.' },
  'background-image': { values: ['none', 'linear-gradient(135deg, #6366f1, #22d3ee)', 'radial-gradient(circle, #fff, #000)'], doc: 'Gambar atau gradien latar belakang.' },
  'background-size': { values: ['cover', 'contain', 'auto', '100% 100%'], doc: 'Ukuran rendering background image.' },
  border: { values: ['1px solid #e5e7eb', '1px solid rgba(255, 255, 255, 0.12)', 'none'], doc: 'Shorthand lebar, gaya, dan warna garis tepi.' },
  'border-color': { values: ['transparent', 'currentColor', '#3a3a3a'], doc: 'Warna border elemen.' },
  'border-radius': { values: ['4px', '6px', '8px', '12px', '9999px', '50%'], doc: 'Kelengkungan sudut border elemen.' },
  outline: { values: ['none', '2px solid #6366f1', '2px solid currentColor'], doc: 'Garis fokus di luar border tanpa menggeser layout.' },
  'box-shadow': { values: ['none', '0 1px 3px rgba(0, 0, 0, 0.12)', '0 10px 25px rgba(0, 0, 0, 0.2)'], doc: 'Efek bayangan di luar atau dalam kotak elemen.' },
  'font-family': { values: ['system-ui, -apple-system, sans-serif', 'ui-monospace, monospace', 'inherit'], doc: 'Daftar font prioritas untuk teks elemen.' },
  'font-size': { values: ['12px', '14px', '16px', '0.875rem', '1rem', 'clamp(1rem, 2vw, 1.5rem)'], doc: 'Ukuran huruf teks.' },
  'font-weight': { values: ['400', '500', '600', '700', 'normal', 'bold'], doc: 'Ketebalan huruf teks.' },
  'line-height': { values: ['1', '1.25', '1.5', '1.6', 'normal'], doc: 'Tinggi baris teks untuk keterbacaan.' },
  'letter-spacing': { values: ['-0.02em', '0', '0.02em', '0.05em'], doc: 'Spasi antar karakter teks.' },
  'text-align': { values: ['left', 'center', 'right', 'justify', 'start', 'end'], doc: 'Perataan horizontal teks.' },
  'text-decoration': { values: ['none', 'underline', 'line-through'], doc: 'Garis dekorasi pada teks.' },
  'text-overflow': { values: ['ellipsis', 'clip'], doc: 'Cara menampilkan teks yang terpotong (memerlukan overflow & nowrap).' },
  'white-space': { values: ['normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line'], doc: 'Cara menangani spasi dan pemotongan baris teks.' },
  overflow: { values: ['visible', 'hidden', 'scroll', 'auto', 'clip'], doc: 'Perilaku konten saat melebihi ukuran kotak.' },
  'overflow-x': { values: ['visible', 'hidden', 'auto', 'scroll'], doc: 'Perilaku overflow sumbu horizontal.' },
  'overflow-y': { values: ['visible', 'hidden', 'auto', 'scroll'], doc: 'Perilaku overflow sumbu vertikal.' },
  opacity: { values: ['0', '0.5', '0.75', '1'], doc: 'Tingkat transparansi elemen (0 sampai 1).' },
  visibility: { values: ['visible', 'hidden', 'collapse'], doc: 'Menyembunyikan elemen tanpa menghapus ruang layoutnya.' },
  cursor: { values: ['pointer', 'default', 'text', 'not-allowed', 'grab', 'col-resize', 'row-resize'], doc: 'Bentuk pointer mouse saat hover di atas elemen.' },
  'user-select': { values: ['none', 'text', 'all', 'auto'], doc: 'Mengontrol apakah teks dapat diblok/seleksi user.' },
  'pointer-events': { values: ['auto', 'none'], doc: 'Mengontrol apakah elemen merespons klik & hover mouse.' },
  transform: { values: ['none', 'translateY(-2px)', 'scale(1.02)', 'rotate(45deg)'], doc: 'Transformasi 2D/3D (geser, skala, rotasi).' },
  transition: { values: ['all 150ms ease', 'background-color 150ms ease, color 150ms ease', 'transform 200ms ease', 'none'], doc: 'Animasi transisi halus antar nilai properti CSS.' },
  animation: { values: ['none', 'fadeIn 200ms ease forwards'], doc: 'Menjalankan animasi berbasis @keyframes.' },
  filter: { values: ['none', 'blur(4px)', 'brightness(0.95)', 'drop-shadow(0 2px 6px rgba(0,0,0,0.2))'], doc: 'Efek grafis seperti blur dan brightness.' },
  'backdrop-filter': { values: ['none', 'blur(8px)', 'blur(12px) saturate(150%)'], doc: 'Efek filter pada area di belakang elemen transparan.' },
  'object-fit': { values: ['cover', 'contain', 'fill', 'scale-down', 'none'], doc: 'Cara gambar/video menyesuaikan kotak container.' },
  'aspect-ratio': { values: ['16 / 9', '4 / 3', '1 / 1', 'auto'], doc: 'Rasio lebar terhadap tinggi kotak elemen.' },
  'scroll-behavior': { values: ['auto', 'smooth'], doc: 'Mengatur efek gulir halus saat navigasi anchor/programatik.' }
};

export const HTML_TAGS = {
  div: { attrs: ['class', 'id', 'role', 'data-'], doc: 'Kontainer generik block-level untuk mengelompokkan elemen.' },
  span: { attrs: ['class', 'id'], doc: 'Kontainer generik inline untuk menata atau memberi hook teks.' },
  section: { attrs: ['class', 'id', 'aria-label', 'aria-labelledby'], doc: 'Bagian semantik tematik pada dokumen HTML.' },
  header: { attrs: ['class', 'id'], doc: 'Area kepala/navigasi pengantar dokumen atau section.' },
  footer: { attrs: ['class', 'id'], doc: 'Area kaki halaman atau section.' },
  main: { attrs: ['class', 'id'], doc: 'Konten utama unik pada halaman HTML.' },
  nav: { attrs: ['class', 'aria-label'], doc: 'Kontainer tautan navigasi utama atau breadcrumb.' },
  article: { attrs: ['class', 'id'], doc: 'Konten mandiri yang utuh (artikel, postingan, kartu).' },
  aside: { attrs: ['class', 'aria-label'], doc: 'Konten samping/panel pendukung di luar alur utama.' },
  a: { attrs: ['href', 'target', 'rel', 'download', 'class'], doc: 'Hyperlink ke halaman, bagian dokumen, atau file lain.' },
  button: { attrs: ['type', 'disabled', 'class', 'aria-label', 'title'], doc: 'Tombol interaktif; gunakan type="button" bila bukan submit.' },
  form: { attrs: ['action', 'method', 'novalidate', 'autocomplete', 'class'], doc: 'Formulir pengumpulan input pengguna.' },
  input: { attrs: ['type', 'name', 'id', 'value', 'placeholder', 'required', 'disabled', 'autocomplete', 'min', 'max'], doc: 'Kolom input data (text, email, password, number, checkbox, file).' },
  label: { attrs: ['for', 'class'], doc: 'Label teks yang terhubung ke kontrol form untuk aksesibilitas.' },
  select: { attrs: ['name', 'id', 'multiple', 'required', 'disabled'], doc: 'Dropdown pilihan daftar opsi.' },
  option: { attrs: ['value', 'selected', 'disabled'], doc: 'Satu opsi item di dalam <select>.' },
  textarea: { attrs: ['name', 'id', 'rows', 'cols', 'placeholder', 'maxlength', 'required'], doc: 'Input teks multi-baris.' },
  img: { attrs: ['src', 'alt', 'width', 'height', 'loading', 'decoding'], doc: 'Menampilkan gambar; sertakan atribut alt deskriptif.' },
  link: { attrs: ['rel', 'href', 'type', 'media'], doc: 'Menghubungkan stylesheet atau ikon eksternal pada <head>.' },
  script: { attrs: ['src', 'type', 'defer', 'async'], doc: 'Menyematkan atau memuat skrip JavaScript/module.' },
  meta: { attrs: ['charset', 'name', 'content', 'http-equiv'], doc: 'Metadata dokumen seperti charset UTF-8 atau viewport.' },
  style: { attrs: ['media'], doc: 'Menyematkan aturan CSS internal.' },
  ul: { attrs: ['class'], doc: 'Daftar item tidak berurutan.' },
  ol: { attrs: ['type', 'start', 'class'], doc: 'Daftar item bernomor/berurutan.' },
  li: { attrs: ['class'], doc: 'Item di dalam <ul> atau <ol>.' },
  table: { attrs: ['class'], doc: 'Tabel data terstruktur baris & kolom.' },
  thead: { attrs: [], doc: 'Kelompok baris header tabel.' },
  tbody: { attrs: [], doc: 'Kelompok baris isi tabel.' },
  tr: { attrs: [], doc: 'Satu baris tabel.' },
  th: { attrs: ['scope', 'colspan', 'rowspan'], doc: 'Sel judul kolom/baris tabel.' },
  td: { attrs: ['colspan', 'rowspan'], doc: 'Sel data tabel.' },
  dialog: { attrs: ['open', 'aria-modal'], doc: 'Elemen dialog atau modal native HTML5.' },
  details: { attrs: ['open'], doc: 'Widget pengungkap (disclosure) yang dapat dibuka/tutup.' },
  summary: { attrs: [], doc: 'Judul ringkasan yang dapat diklik pada <details>.' },
  svg: { attrs: ['viewBox', 'width', 'height', 'fill', 'stroke', 'xmlns'], doc: 'Grafik vektor skalabel inline.' },
  canvas: { attrs: ['width', 'height', 'id'], doc: 'Area kanvas rendering grafis 2D atau WebGL.' },
  p: { attrs: ['class'], doc: 'Paragraf teks.' },
  h1: { attrs: ['class', 'id'], doc: 'Heading level 1 (judul utama).' },
  h2: { attrs: ['class', 'id'], doc: 'Heading level 2.' },
  h3: { attrs: ['class', 'id'], doc: 'Heading level 3.' }
};

export const HTML_GLOBAL_ATTRS = [
  'id', 'class', 'style', 'title', 'hidden', 'tabindex', 'role',
  'aria-label', 'aria-hidden', 'aria-expanded', 'aria-selected', 'data-'
];

export const HTML_ATTR_VALUES = {
  type: ['button', 'submit', 'reset', 'text', 'email', 'password', 'number', 'checkbox', 'radio', 'file', 'search', 'url', 'date', 'module', 'text/javascript'],
  rel: ['stylesheet', 'icon', 'noopener noreferrer', 'preload', 'canonical'],
  method: ['GET', 'POST'],
  target: ['_blank', '_self'],
  loading: ['lazy', 'eager'],
  decoding: ['async', 'sync', 'auto'],
  autocomplete: ['on', 'off', 'email', 'username', 'current-password', 'new-password'],
  role: ['button', 'dialog', 'menu', 'menuitem', 'tablist', 'tab', 'tabpanel', 'navigation', 'main', 'alert', 'status']
};

export const HOVER_DOCS = {
  async: { kind: 'keyword', sig: 'async function / async () =>', doc: 'Menandai fungsi asynchronous yang selalu mengembalikan Promise dan mengizinkan await.' },
  await: { kind: 'keyword', sig: 'await expression', doc: 'Menjeda eksekusi fungsi async hingga Promise selesai resolved/rejected.' },
  const: { kind: 'keyword', sig: 'const identifier = value', doc: 'Deklarasi variabel block-scoped yang referensinya tidak dapat di-reassign.' },
  let: { kind: 'keyword', sig: 'let identifier = value', doc: 'Deklarasi variabel block-scoped yang nilainya dapat diubah.' },
  interface: { kind: 'keyword (TS)', sig: 'interface Name { ... }', doc: 'Mendefinisikan kontrak bentuk tipe objek pada TypeScript.' },
  type: { kind: 'keyword (TS)', sig: 'type Alias = ...', doc: 'Mendefinisikan type alias, union, atau intersection di TypeScript.' },
  export: { kind: 'keyword (ESM)', sig: 'export / export default', doc: 'Mengekspor fungsi, kelas, tipe, atau nilai agar bisa diimpor modul lain.' },
  import: { kind: 'keyword (ESM)', sig: 'import { ... } from "module"', doc: 'Mengimpor binding dari modul lokal atau paket eksternal.' },
  Promise: { kind: 'class', sig: 'new Promise<T>((resolve, reject) => ...)', doc: 'Representasi nilai hasil operasi asynchronous di masa depan.' },
  localStorage: { kind: 'Web API', sig: 'window.localStorage: Storage', doc: 'Penyimpanan key-value persisten per origin pada browser.' },
  SELECT: { kind: 'SQL Keyword', sig: 'SELECT cols FROM table WHERE ...', doc: 'Mengambil baris data dari tabel atau view SQL.' },
  JOIN: { kind: 'SQL Keyword', sig: 'INNER | LEFT | RIGHT JOIN table ON cond', doc: 'Menggabungkan baris dari dua tabel berdasarkan kolom relasi.' },
  ...Object.fromEntries(
    Object.entries(CSS_PROPERTIES).map(([prop, info]) => [
      prop,
      { kind: 'CSS Property', sig: `${prop}: ${info.values.slice(0, 4).join(' | ')}`, doc: info.doc }
    ])
  ),
  ...Object.fromEntries(
    Object.entries(HTML_TAGS).map(([tag, info]) => [
      tag,
      { kind: 'HTML Tag', sig: `<${tag}${info.attrs.length ? ` ${info.attrs.slice(0, 2).join('="..." ')}="..."` : ''}>`, doc: info.doc }
    ])
  )
};

export const BUILTIN_SNIPPETS = [
  { label: 'clg', detail: 'console.log(...)', langs: ['javascript', 'jsx', 'typescript', 'tsx'], template: 'console.log(${1:value});' },
  { label: 'fn', detail: 'Function declaration', langs: ['javascript', 'jsx', 'typescript', 'tsx'], template: 'function ${1:name}(${2:params}) {\n  ${0}\n}' },
  { label: 'afn', detail: 'Async arrow function', langs: ['javascript', 'jsx', 'typescript', 'tsx'], template: 'const ${1:name} = async (${2:params}) => {\n  ${0}\n};' },
  { label: 'tryc', detail: 'Try / Catch block', langs: ['javascript', 'jsx', 'typescript', 'tsx'], template: 'try {\n  ${1}\n} catch (${2:err}) {\n  console.error(${2:err});\n}' },
  { label: 'fet', detail: 'Async Fetch JSON', langs: ['javascript', 'jsx', 'typescript', 'tsx'], template: 'const res = await fetch(${1:\'/api/endpoint\'});\nif (!res.ok) throw new Error(`HTTP ${res.status}`);\nconst ${2:data} = await res.json();' },
  { label: 'ael', detail: 'addEventListener', langs: ['javascript', 'jsx', 'typescript', 'tsx'], template: '${1:el}.addEventListener(\'${2:click}\', (${3:e}) => {\n  ${0}\n});' },
  { label: 'rfc', detail: 'React Functional Component', langs: ['jsx', 'tsx', 'javascript', 'typescript'], template: 'export function ${1:ComponentName}({ ${2:props} }) {\n  return (\n    <div>\n      ${0}\n    </div>\n  );\n}' },
  { label: 'ust', detail: 'React useState Hook', langs: ['jsx', 'tsx', 'javascript', 'typescript'], template: 'const [${1:state}, set${1:State}] = useState(${2:null});' },
  { label: 'uef', detail: 'React useEffect Hook', langs: ['jsx', 'tsx', 'javascript', 'typescript'], template: 'useEffect(() => {\n  ${0}\n}, [${1}]);' },
  { label: 'html5', detail: 'HTML5 Boilerplate', langs: ['html', 'htm'], template: '<!DOCTYPE html>\n<html lang="id">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>${1:App}</title>\n</head>\n<body>\n  ${0}\n</body>\n</html>' },
  { label: 'flexcenter', detail: 'CSS Flex Center', langs: ['css', 'scss'], template: 'display: flex;\nalign-items: center;\njustify-content: center;\ngap: ${1:12px};' },
  { label: 'rootvars', detail: 'CSS :root Custom Properties', langs: ['css', 'scss'], template: ':root {\n  --primary: ${1:#6366f1};\n  --bg: ${2:#0f172a};\n  --text: ${3:#f8fafc};\n}' },
  { label: 'def', detail: 'Python Function', langs: ['python'], template: 'def ${1:name}(${2:args}):\n    ${0:pass}' },
  { label: 'pymain', detail: 'Python __main__ guard', langs: ['python'], template: 'if __name__ == "__main__":\n    ${1:main()}' },
  { label: 'gofn', detail: 'Go Function', langs: ['go'], template: 'func ${1:Name}(${2:params}) ${3:error} {\n\t${0}\n}' },
  { label: 'iferr', detail: 'Go Error Check', langs: ['go'], template: 'if err != nil {\n\treturn ${1:err}\n}' },
  { label: 'phpfn', detail: 'PHP Function', langs: ['php'], template: 'function ${1:name}(${2:$param}) {\n    ${0}\n}' },
  { label: 'sel', detail: 'SQL SELECT Query', langs: ['sql'], template: 'SELECT ${1:*}\nFROM ${2:table_name}\nWHERE ${3:id = 1};' },
  { label: 'crt', detail: 'SQL CREATE TABLE', langs: ['sql'], template: 'CREATE TABLE IF NOT EXISTS ${1:table_name} (\n  id INTEGER PRIMARY KEY,\n  ${2:name} TEXT NOT NULL\n);' }
];

export const LANGUAGE_KEYWORDS = {
  javascript: ['async', 'await', 'const', 'let', 'function', 'return', 'export', 'import', 'default', 'class', 'extends', 'try', 'catch', 'finally', 'throw', 'Promise', 'fetch', 'console', 'document', 'window', 'localStorage', 'JSON', 'URLSearchParams'],
  jsx: ['async', 'await', 'const', 'let', 'function', 'return', 'export', 'import', 'default', 'class', 'useState', 'useEffect', 'useRef', 'useMemo', 'useCallback'],
  typescript: ['interface', 'type', 'enum', 'implements', 'readonly', 'Partial', 'Record', 'Pick', 'Omit', 'Promise', 'async', 'await', 'const', 'export', 'import'],
  tsx: ['interface', 'type', 'const', 'function', 'return', 'export', 'import', 'useState', 'useEffect', 'ReactNode'],
  python: ['def', 'class', 'async', 'await', 'import', 'from', 'return', 'yield', 'with', 'try', 'except', 'finally', 'raise', 'lambda', 'print', 'len', 'range', 'enumerate', 'isinstance', 'True', 'False', 'None'],
  go: ['package', 'import', 'func', 'type', 'struct', 'interface', 'return', 'defer', 'go', 'chan', 'select', 'range', 'make', 'append', 'len', 'error', 'nil', 'fmt'],
  rust: ['fn', 'pub', 'struct', 'enum', 'impl', 'trait', 'let', 'mut', 'match', 'use', 'mod', 'Result', 'Option', 'Some', 'None', 'Ok', 'Err', 'Vec', 'String', 'println!'],
  php: ['function', 'class', 'public', 'private', 'protected', 'static', 'namespace', 'use', 'require_once', 'include_once', 'return', 'echo', 'array', 'json_encode', 'json_decode', 'str_replace', 'htmlspecialchars', 'explode', 'implode', 'header', 'PDO'],
  java: ['public', 'private', 'protected', 'class', 'interface', 'extends', 'implements', 'static', 'void', 'return', 'new', 'String', 'List', 'Map', 'System.out.println'],
  sql: ['SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE', 'ALTER', 'DROP', 'JOIN', 'LEFT JOIN', 'INNER JOIN', 'GROUP BY', 'ORDER BY', 'LIMIT', 'HAVING', 'COUNT', 'COALESCE'],
  bash: ['echo', 'export', 'local', 'if', 'then', 'elif', 'else', 'fi', 'for', 'do', 'done', 'while', 'case', 'esac', 'curl', 'grep', 'sed', 'awk']
};

export function extractDocumentFunctionsAndSymbols(docText, lang) {
  const lines = String(docText || '').split('\n');
  const results = [];
  const seen = new Set();

  const grabDocComment = (lineIdx) => {
    const comments = [];
    for (let k = lineIdx - 1; k >= Math.max(0, lineIdx - 5); k--) {
      const t = lines[k].trim();
      if (t.startsWith('//') || t.startsWith('#')) {
        comments.unshift(t.replace(/^\/\/\s?|^#\s?/, ''));
      } else if (t.endsWith('*/') || t.startsWith('*') || t.startsWith('/**')) {
        const cleaned = t.replace(/^\/\*\*?\s?|\*\/$/g, '').replace(/^\*\s?/, '').trim();
        if (cleaned) comments.unshift(cleaned);
        if (t.startsWith('/**') || t.startsWith('/*')) break;
      } else {
        break;
      }
    }
    return comments.join(' ').trim();
  };

  const pushSym = (name, kind, lineNum, paramsStr = '', returnType = '', doc = '') => {
    if (!name || seen.has(`${kind}:${name}:${lineNum}`)) return;
    seen.add(`${kind}:${name}:${lineNum}`);
    const params = paramsStr
      ? paramsStr.split(',').map((p) => p.trim()).filter(Boolean)
      : [];
    const sig = kind === 'function' || kind === 'method'
      ? `${name}(${params.join(', ')})${returnType ? `: ${returnType}` : ''}`
      : `${kind} ${name}`;
    results.push({ name, kind, line: lineNum, params, returnType, label: sig, doc });
  };

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    const ln = i + 1;

    if (['javascript', 'jsx', 'typescript', 'tsx', 'js', 'ts'].includes(lang)) {
      const fnM = t.match(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\*?\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>]+>)?\s*\(([^)]*)\)(?:\s*:\s*([^\{]+))?/);
      if (fnM) {
        pushSym(fnM[1], 'function', ln, fnM[2], (fnM[3] || '').trim(), grabDocComment(i));
        continue;
      }
      const arrowM = t.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)(?:\s*:\s*[^=]+)?\s*=\s*(?:async\s*)?(?:<[^>]+>\s*)?\(([^)]*)\)(?:\s*:\s*([^=>{]+))?\s*=>/);
      if (arrowM) {
        pushSym(arrowM[1], 'function', ln, arrowM[2], (arrowM[3] || '').trim(), grabDocComment(i));
        continue;
      }
      const clsM = t.match(/^(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
      if (clsM) {
        pushSym(clsM[1], 'class', ln, '', '', grabDocComment(i));
        continue;
      }
      const tsM = t.match(/^(?:export\s+)?(interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
      if (tsM) {
        pushSym(tsM[2], tsM[1], ln, '', '', grabDocComment(i));
        continue;
      }
      const varM = t.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/);
      if (varM) {
        pushSym(varM[1], 'variable', ln, '', '', grabDocComment(i));
      }
    } else if (['css', 'scss', 'sass'].includes(lang)) {
      const varM = t.match(/^(--[A-Za-z0-9_-]+)\s*:\s*([^;]+)/);
      if (varM) {
        pushSym(varM[1], 'property', ln, '', varM[2].trim(), '');
        continue;
      }
      const ruleM = t.match(/^([.#@:A-Za-z][^{;\n]{0,60})\{/);
      if (ruleM) {
        const sel = ruleM[1].trim();
        if (sel && !sel.startsWith('/*')) pushSym(sel, 'selector', ln, '', '', '');
      }
    } else if (['html', 'htm', 'vue', 'svelte'].includes(lang)) {
      const idM = t.match(/<([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*\bid\s*=\s*["']([^"']+)["']/);
      if (idM) {
        pushSym(`${idM[1]}#${idM[2]}`, 'element', ln, '', '', '');
      }
    } else if (lang === 'python') {
      const pyFn = t.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)(?:\s*->\s*([^:]+))?:/);
      if (pyFn) pushSym(pyFn[1], 'function', ln, pyFn[2], (pyFn[3] || '').trim(), grabDocComment(i));
      const pyCls = t.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (pyCls) pushSym(pyCls[1], 'class', ln, '', '', grabDocComment(i));
    } else if (lang === 'go') {
      const goFn = t.match(/^func\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*([^{\n]*)/);
      if (goFn) pushSym(goFn[1], 'function', ln, goFn[2], (goFn[3] || '').trim(), grabDocComment(i));
    } else if (lang === 'php') {
      const phpFn = t.match(/^(?:(?:public|protected|private|static|final)\s+)*function\s+&?\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/);
      if (phpFn) pushSym(phpFn[1], 'function', ln, phpFn[2], '', grabDocComment(i));
      const phpCls = t.match(/^(?:abstract\s+|final\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (phpCls) pushSym(phpCls[1], 'class', ln, '', '', grabDocComment(i));
    } else if (lang === 'rust') {
      const rsFn = t.match(/^(?:pub(?:\([^)]+\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)(?:\s*->\s*([^{\n]+))?/);
      if (rsFn) pushSym(rsFn[1], 'function', ln, rsFn[2], (rsFn[3] || '').trim(), grabDocComment(i));
    }
  }
  return results;
}
