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
		.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric:true }))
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

function ShelfChooseZips() {
	const files = remote.dialog.showOpenDialogSync({ title:'Choose Comic Zips', properties:['openFile', 'multiSelections'], filters:[{ name:'Comic Zip', extensions:['zip', 'cbz'] }] })
	if (files != undefined) ShelfImport(files)
}

function ShelfDrop(e) {
	e.preventDefault()
	const files = [...e.dataTransfer.files].map(file => file.path).filter(file => /\.(zip|cbz)$/i.test(file))
	if (files.length == 0) PopAlert('Please Drop Zip or Cbz Files.', 'danger')
	else ShelfImport(files)
}

async function ShelfImport(files) {
	if (shelfImporting) { PopAlert('Please Finish the Current Import First.', 'danger'); return }
	shelfImporting = true
	let added = 0
	try {
		for (let i = 0; i < files.length; i++) {
			try {
				const result = await ShelfImportOne(files[i], `${i + 1} / ${files.length}`)
				if (result == 'stop') break
				if (result == 'saved') added++
			} catch(err) {
				console.error(err)
				error(`Import "${lastSlash(files[i], '\\')}" -> ${err}`)
			}
		}
	} finally {
		shelfImporting = false
		document.getElementById('shelf-form').style.display = 'none'
	}
	if (added > 0) PopAlert(`${added} Comic Added To Bookshelf.`)
}

async function ShelfImportOne(file, position) {
	const zip = new (require('node-stream-zip')).async({ file:file })
	let cover = null
	try {
		const entries = await zip.entries(), images = ShelfImages(entries)
		if (images.length == 0) throw 'There is no Image in This Zip.'

		const authors = ShelfNames(artistsDB, 'author'), characters = ShelfNames(charactersDB, 'characters')
		const book = ShelfGuess(lastSlash(file, '\\').replace(/\.[^.]+$/, ''), authors, characters)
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
		const card = document.createElement('button'), dir = ShelfRoot()+'\\'+book.dir
		card.type = 'button'
		card.title = 'Open Folder'
		card.onclick = async () => { const err = await remote.shell.openPath(dir); if (err) PopAlert(err, 'danger') }
		// shortcut: covers are the full size first image, make thumbs when a big shelf scrolls slowly
		const img = add(card, 'img', '')
		img.loading = 'lazy'
		img.alt = ''
		img.onerror = () => { img.onerror = null; img.src = 'Image/no-img-300x300.png' }
		img.src = require('url').pathToFileURL(dir+'\\'+book.cover).href
		add(card, 'strong', book.title)
		add(card, 'span', 'Author: '+book.author)
		if (book.characters.length > 0) add(card, 'span', 'Characters: '+book.characters.join(', '))
		if (book.number != '') add(card, 'span', 'Number: '+book.number)
		add(card, 'small', dir)
		return card
	})
	document.getElementById('shelf-list').replaceChildren(...cards)
	const empty = document.getElementById('shelf-empty')
	empty.style.display = books.length == 0 ? 'block' : 'none'
	empty.textContent = shelfBooks.length == 0 ? 'Drop Your Comic Zips Here, or Click Add Zips.' : 'No Comic has been Found.'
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
