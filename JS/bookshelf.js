const shelfImageExts = ['jpg','jpeg','png','webp','gif','bmp','avif']
let shelfBooks = [], shelfImporting = false

// Recognition
function ShelfFindKnown(text, names) {
	const found = [], lower = text.toLowerCase()
	for (const name of names) {
		const at = lower.indexOf(name.toLowerCase())
		if (name.length < 2 || at < 0) continue
		// "Ann" must not match inside "Hannah", Asian names have no spaces so they can match anywhere
		const around = (lower[at - 1] || ' ')+(lower[at + name.length] || ' ')
		if (/^[\x00-\x7f]+$/.test(name) && /[a-z0-9]/.test(around)) continue
		found.push(name)
	}
	return found.sort((a, b) => b.length - a.length)
}

function ShelfGuess(name, authors = [], characters = []) {
	const book = { number:'', author:'', title:'', characters:[] }
	let text = name.replace(/_/g, ' ').replace(/[【［]/g, '[').replace(/[】］]/g, ']').replace(/（/g, '(').replace(/）/g, ')').trim()
	book.characters = ShelfFindKnown(text, characters)

	const patterns = [/^[\[(](\d{3,})[\])]\s*-?\s*/, /^(\d{3,})\s*(?:[-.]\s*|(?=[\[(])|$)/, /^(\d{5,})\s+/, /(?:#|\bNo\.?\s*|編號\s*)(\d+)/i, /[\[(](\d{5,})[\])]/]
	for (const pattern of patterns) {
		const match = text.match(pattern)
		// (2023) is a year, not a number
		if (match == null || /^[\[(](19|20)\d\d[\])]/.test(match[0])) continue
		book.number = match[1]
		text = text.replace(match[0], ' ').trim()
		break
	}

	// (C99) [Artist] Title, The event or year is not needed
	text = text.replace(/^\([^)]*\)\s*(?=\[)/, '')
	let match = text.match(/^\[([^\]]+)\]\s*(.*)$/)
	if (match != null) {
		// [Group (Artist)] Title
		const artist = match[1].match(/\(([^)]+)\)\s*$/)
		book.author = (artist == null ? match[1] : artist[1]).trim()
		text = match[2]
	} else if ((match = text.match(/^(.+?)\s+-\s+(.+)$/)) != null) {
		book.author = match[1].trim()
		text = match[2]
	} else book.author = ShelfFindKnown(text, authors)[0] || ''

	// [English] [Digital] after the title
	book.title = text.replace(/(\s*\[[^\]]*\])+\s*$/, '').trim()
	return book
}

function ShelfReadComicInfo(xml, book) {
	const doc = new DOMParser().parseFromString(xml, 'text/xml')
	const get = tag => { const e = doc.getElementsByTagName(tag)[0]; return e == undefined ? '' : e.textContent.trim() }
	book.author = get('Writer') || get('Penciller') || book.author
	book.title = get('Title') || get('Series') || book.title
	book.number = book.number || get('Number')
	if (get('Characters') != '') book.characters = ShelfSplit(get('Characters'))
}

function ShelfSplit(text) { return text.split(/[,，、]/).map(name => name.trim()).filter(name => name != '') }

function ShelfFolderName(text) {
	const name = toFileName(text).replace(/[\x00-\x1f]/g, '').trim().substr(0, 100).replace(/[. ]+$/, '')
	return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? '_'+name : name
}

function ShelfImages(entries) {
	return Object.values(entries).filter(entry => !entry.isDirectory && !/(^|\/)(__MACOSX\/|\.)/.test(entry.name) && shelfImageExts.includes(fileExt(entry.name).toLowerCase()))
		.sort((a, b) => ShelfOrder(a.name.split('/'), b.name.split('/')))
}

// Compare folder by folder, as one text "Chapter 1.5/" comes before "Chapter 1/"
function ShelfOrder(a, b) {
	const i = a.findIndex((name, i) => name !== b[i])
	if (i < 0 || b[i] == undefined) return a.length - b.length
	return a[i].localeCompare(b[i], undefined, { numeric:true })
}

function ShelfSearch(books, text) {
	const words = text.toLowerCase().split(/\s+/).filter(word => word != '')
	return books.filter(book => {
		const info = [book.number, book.author, book.title, ...book.characters].join('\n').toLowerCase()
		return words.every(word => info.includes(word))
	})
}

// Import
function ShelfRoot() { return setting.file_location+'\\Comics' }

function ShelfNames(list, key) { return [...new Set(list.filter(name => typeof name == 'string').concat(shelfBooks.flatMap(book => book[key])))] }

function ShelfChooseFiles() {
	const files = remote.dialog.showOpenDialogSync({ title:'Choose Zips or Pictures', properties:['openFile', 'multiSelections'], filters:[{ name:'Zips and Pictures', extensions:['zip', 'cbz', ...shelfImageExts] }] })
	if (files != undefined) ShelfImport(files)
}

function ShelfChooseFolders() {
	const folders = remote.dialog.showOpenDialogSync({ title:'Choose Comic Folders', properties:['openDirectory', 'multiSelections'] })
	if (folders != undefined) ShelfImport(folders)
}

function ShelfDrop(e) {
	e.preventDefault()
	const files = [...e.dataTransfer.files].map(file => file.path)
	if (files.length > 0) ShelfImport(files)
}

function ShelfIsZip(file) { return /\.(zip|cbz)$/i.test(file) }

// Links are not followed, they can point back to their own folder
async function ShelfList(dir, scan) {
	let list
	try { list = await fs.promises.readdir(dir, { withFileTypes:true }) } catch(err) { console.error(err); scan.unread++; return [] }
	scan.count += list.length
	if (scan.count > 100000) throw 'This Folder is Too Big, Please Choose a Smaller One.'
	scan.unread += list.filter(entry => entry.isSymbolicLink()).length
	return list.filter(entry => !entry.isSymbolicLink() && !/^(\..*|__MACOSX|\$RECYCLE\.BIN|System Volume Information)$/i.test(entry.name))
		.map(entry => ({ name:entry.name, path:dir+'\\'+entry.name, isDirectory:entry.isDirectory() }))
		.sort((a, b) => ShelfOrder([a.name], [b.name]))
}

async function ShelfWalk(list, scan, base = '') {
	const files = []
	for (const entry of list) {
		if (entry.isDirectory) files.push(...await ShelfWalk(await ShelfList(entry.path, scan), scan, base+entry.name+'/'))
		else files.push({ ...entry, name:base+entry.name })
	}
	return files
}

// A folder with pictures in it is one comic, any other folder is searched for comics
async function ShelfFolder(dir, scan) {
	const list = await ShelfList(dir, scan), sources = []
	if (ShelfImages(list).length > 0) return [{ file:dir, files:await ShelfWalk(list, scan) }]
	for (const entry of list) {
		if (entry.isDirectory) sources.push(...await ShelfFolder(entry.path, scan))
		else if (ShelfIsZip(entry.name)) sources.push({ file:entry.path })
	}
	return sources
}

// Every comic in the chosen files, pictures chosen by themselves are together one comic
async function ShelfSources(paths) {
	const sources = [], pictures = [], scan = { count:0, unread:0 }
	let skipped = 0, failed = 0
	for (const path of paths) {
		try {
			if (fs.statSync(path).isDirectory()) sources.push(...await ShelfFolder(path, scan))
			else if (ShelfIsZip(path)) sources.push({ file:path })
			else if (shelfImageExts.includes(fileExt(path).toLowerCase())) pictures.push({ name:lastSlash(path, '\\'), path:path, isDirectory:false })
			else skipped++
		} catch(err) {
			failed++
			error(`Import "${lastSlash(path, '\\') || path}" -> ${err}`)
		}
	}
	if (pictures.length > 0) sources.push({ file:pictures[0].path.substring(0, pictures[0].path.lastIndexOf('\\')), files:pictures })
	if (skipped > 0) PopAlert(`${skipped} File Skipped, Only Zip, Cbz, Pictures and Folders can be Added.`, 'danger')
	if (scan.unread > 0) PopAlert(`${scan.unread} Folders or Links Could not be Read.`, 'danger')
	if (sources.length == 0 && skipped == 0 && failed == 0) PopAlert('There is no Comic in This Folder.', 'danger')
	return sources
}

// Pictures on the disk with the same functions as a zip
function ShelfDisk(files) {
	return {
		entries:async () => files,
		entryData:entry => fs.promises.readFile(entry.path),
		extract:(entry, to) => fs.promises.copyFile(entry.path, to),
		close:async () => {}
	}
}

async function ShelfImport(paths) {
	if (shelfImporting) { PopAlert('Please Finish the Current Import First.', 'danger'); return }
	shelfImporting = true
	let added = 0
	try {
		const sources = await ShelfSources(paths)
		for (let i = 0; i < sources.length; i++) {
			try {
				const result = await ShelfImportOne(sources[i], `${i + 1} / ${sources.length}`)
				if (result == 'stop') break
				if (result == 'saved') added++
			} catch(err) {
				console.error(err)
				error(`Import "${lastSlash(sources[i].file, '\\')}" -> ${err}`)
			}
		}
	} finally {
		shelfImporting = false
		document.getElementById('shelf-form').style.display = 'none'
	}
	if (added > 0) PopAlert(`${added} Comic Added To Bookshelf.`)
}

async function ShelfImportOne({ file, files }, position) {
	// Names in the zip are never used as a path, so a strange name like "/" is not a reason to refuse it
	const zip = files == undefined ? new (require('node-stream-zip')).async({ file:file, skipEntryNameValidation:true }) : ShelfDisk(files)
	let cover = null
	try {
		const entries = await zip.entries()
		for (const entry of Object.values(entries)) entry.name = entry.name.replace(/\\/g, '/')
		const images = ShelfImages(entries)
		if (images.length == 0) throw 'There is no Image in This Zip.'

		const authors = ShelfNames(artistsDB, 'author'), characters = ShelfNames(charactersDB, 'characters')
		const book = ShelfGuess(lastSlash(file, '\\').replace(/\.(zip|cbz)$/i, ''), authors, characters)
		// Fill the blanks from the folder inside the zip
		const folder = images[0].name.split('/')
		if (folder.length > 1) {
			const inner = ShelfGuess(folder[0], authors, characters)
			for (const key in book) if (book[key].length == 0) book[key] = inner[key]
		}
		const info = Object.values(entries).find(entry => /(^|\/)ComicInfo\.xml$/i.test(entry.name))
		if (info != undefined) ShelfReadComicInfo((await zip.entryData(info)).toString('utf8'), book)

		cover = URL.createObjectURL(new Blob([await zip.entryData(images[0])]))
		while (true) {
			const answer = await ShelfAsk(book, { file:file, position:position, cover:cover, count:images.length, authors:authors })
			if (typeof answer == 'string') return answer
			Object.assign(book, answer)
			// Same author with different letter case is the same author
			book.author = authors.find(name => name.toLowerCase() == book.author.toLowerCase()) || book.author

			const dir = ShelfFolderName(book.author)+'\\'+ShelfFolderName(book.title), target = ShelfRoot()+'\\'+dir
			if (dir.startsWith('\\') || dir.endsWith('\\')) { PopAlert('This Author or Name Cannot be Used as Folder Name.', 'danger'); continue }
			if (fs.existsSync(target)) { PopAlert('This Author Already has a Comic With This Name.', 'danger'); continue }
			await ShelfSave(zip, images, book, dir, target)
			return 'saved'
		}
	} finally {
		if (cover != null) URL.revokeObjectURL(cover)
		await zip.close()
	}
}

async function ShelfSave(zip, images, book, dir, target) {
	// Extract in temp first, so a broken zip never leaves a half comic in the shelf
	const temp = `${dirTmp}\\shelf-${Date.now()}`
	fs.mkdirSync(temp, { recursive:true })
	try {
		const length = Math.max(3, String(images.length).length), names = []
		for (let i = 0; i < images.length; i++) {
			names[i] = String(i + 1).padStart(length, '0')+'.'+fileExt(images[i].name).toLowerCase()
			await zip.extract(images[i], temp+'\\'+names[i])
		}
		fs.mkdirSync(target.substring(0, target.lastIndexOf('\\')), { recursive:true })
		fs.renameSync(temp, target)
		const doc = { number:book.number, author:book.author, title:book.title, characters:book.characters, dir:dir, cover:names[0], count:images.length }
		// Upsert, because the folder of an old record can be removed by hand
		await new Promise((resolve, reject) => db.bookshelf.update({ dir:dir }, doc, { upsert:true }, err => err ? reject(err) : resolve()))
	} finally {
		fs.rmSync(temp, { recursive:true, force:true })
	}
	await ShelfLoad()
}

function ShelfAsk(book, options) {
	const form = document.getElementById('shelf-form'), get = name => form.querySelector(`[name="${name}"]`)
	document.getElementById('shelf-form-title').textContent = `Is This Correct? (${options.position})`
	document.getElementById('shelf-form-file').textContent = `${lastSlash(options.file, '\\')} - ${options.count} Images`
	document.getElementById('shelf-form-cover').src = options.cover
	document.getElementById('shelf-authors').replaceChildren(...options.authors.map(name => new Option(name)))
	for (const name of ['author', 'title', 'number']) get(name).value = book[name]
	get('characters').value = book.characters.join(', ')
	const buttons = form.querySelectorAll('button')
	for (const button of buttons) button.disabled = false
	form.style.display = 'flex'
	const empty = ['author', 'title', 'characters', 'number'].find(name => get(name).value == '')
	get(empty || 'author').focus()

	return new Promise(resolve => {
		const done = answer => {
			for (const button of buttons) button.disabled = true
			resolve(answer)
		}
		form.onsubmit = e => {
			e.preventDefault()
			done({ author:get('author').value.trim(), title:get('title').value.trim(), number:get('number').value.trim(), characters:ShelfSplit(get('characters').value) })
		}
		document.getElementById('shelf-form-skip').onclick = () => done('skipped')
		document.getElementById('shelf-form-stop').onclick = () => done('stop')
	})
}

// Bookshelf
function ShelfLoad() {
	return new Promise(resolve => db.bookshelf.find({}, (err, doc) => {
		if (err) error('LoadingBookshelf->'+err)
		else {
			shelfBooks = doc.sort((a, b) => a.author.localeCompare(b.author) || a.title.localeCompare(b.title, undefined, { numeric:true }))
			ShelfRender()
		}
		resolve()
	}))
}

function ShelfRender() {
	const books = ShelfSearch(shelfBooks, document.getElementById('shelf-search').value)
	const add = (parent, tag, text) => { const e = document.createElement(tag); e.textContent = text; parent.appendChild(e); return e }
	const cards = books.map(book => {
		const card = document.createElement('div'), dir = ShelfRoot()+'\\'+book.dir
		const read = add(card, 'button', ''), folder = add(card, 'button', dir)
		read.type = folder.type = 'button'
		read.title = 'Read'
		read.onclick = () => ShelfRead(dir)
		folder.title = 'Open Folder'
		folder.onclick = async () => { const err = await remote.shell.openPath(dir); if (err) PopAlert(err, 'danger') }
		// shortcut: covers are the full size first image, make thumbs when a big shelf scrolls slowly
		const img = add(read, 'img', '')
		img.loading = 'lazy'
		img.alt = ''
		img.onerror = () => { img.onerror = null; img.src = 'Image/no-img-300x300.png' }
		img.src = require('url').pathToFileURL(dir+'\\'+book.cover).href
		add(read, 'strong', book.title)
		add(read, 'span', 'Author: '+book.author)
		if (book.characters.length > 0) add(read, 'span', 'Characters: '+book.characters.join(', '))
		if (book.number != '') add(read, 'span', 'Number: '+book.number)
		return card
	})
	document.getElementById('shelf-list').replaceChildren(...cards)
	const empty = document.getElementById('shelf-empty')
	empty.style.display = books.length == 0 ? 'block' : 'none'
	empty.textContent = shelfBooks.length == 0 ? 'Drop Your Comic Zips, Pictures or Folders Here, or Use the Add Buttons.' : 'No Comic has been Found.'
}

async function ShelfRead(dir) {
	const images = ShelfImages(await ShelfList(dir, { count:0, unread:0 }))
	// Only from the bookshelf itself, a second click must not open the reader twice
	if (keydownEventIndex != 6) return
	// The import form would open hidden behind the reader and take its key presses
	if (shelfImporting) { PopAlert('Please Finish the Current Import First.', 'danger'); return }
	SliderManager.Set(images.map(image => require('url').pathToFileURL(image.path).href))
	SliderManager.Open(0)
}

function OpenBookshelf() {
	keydownEventIndex = 6
	document.getElementById('bookshelf-panel').style.display = 'block'
	ShelfLoad()
}

function CloseBookshelf() {
	if (shelfImporting) { PopAlert('Please Finish the Current Import First.', 'danger'); return }
	document.getElementById('bookshelf-panel').style.display = 'none'
	keydownEventIndex = 0
}

function BookshelfKeyEvents(ctrl, shift, key) { if (!ctrl && !shift && key == 27) CloseBookshelf() }
