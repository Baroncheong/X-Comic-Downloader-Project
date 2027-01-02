class XlecxAPI {
	#status = [403, 404, 500, 503]
	#statusMessage = [
		"You don't have the permission to View this Page.",
		"Page Not Found.",
		"Internal Server Error.",
		"Server is unavailable at this Time."
	]

	constructor() {
		this.baseURL = 'https://xlecx.one'
		this.groupURL = '/xfsearch/group/'
		this.artistURL = '/xfsearch/artist/'
		this.parodyURL = '/xfsearch/parody/'
		this.tagURL = '/tags/'
		this.searchURL = '/index.php?do=search'
	}

	#lastSlash(str) {
		const base = new String(str).substring(str.lastIndexOf('/') + 1)
		return base
	}

	#getOverviewPages(text) {
		// Video posts show a duration (01:26) instead of an image count
		const pages = parseInt(text)
		return Number.isNaN(pages) || text.includes(':') ? null : pages
	}

	#getThumb(text) {
		return text.replace(/^(https?:)?\/\/(www\.)?xlecx\.(one|org|com)/, '')
	}

	// Older posts have their cover only inside an HTML comment
	#getCover(card) {
		const cover = card.innerHTML.match(/\/uploads\/[^"'|<>]+/)
		return cover == null ? '' : cover[0]
	}

	#parseCards(htmlDoc) {
		const arr = [], cards = htmlDoc.querySelectorAll('a.thumb--model')
		for (let i = 0; i < cards.length; i++) {
			const title = cards[i].querySelector('.thumb__title')
			// A link inside a card's text splits it in two, the second half only repeats the cover
			if (title == null) {
				if (arr.length > 0 && arr[arr.length - 1].thumb == '') arr[arr.length - 1].thumb = this.#getCover(cards[i])
				continue
			}
			const url = cards[i].getAttribute('href'), label = cards[i].querySelector('.thumb__label--time'), img = cards[i].querySelector('.thumb__img img')
			arr.push({
				"id": this.#lastSlash(url),
				"title": title.textContent,
				"thumb": img == null ? this.#getCover(cards[i]) : this.#getThumb(img.getAttribute('data-src') || img.getAttribute('src') || ''),
				"pages": label == null ? null : this.#getOverviewPages(label.textContent),
				"url": url
			})
		}
		return arr
	}

	#parsePagination(htmlDoc) {
		const arr = [], li = htmlDoc.querySelectorAll('.pagination__pages > *')
		for (let i = 0; i < li.length; i++) {
			let value = li[i].textContent.trim(), page = null
			if (value == 'Back') value = '<'
			else if (value == 'Next') value = '>'

			if (li[i].tagName != 'SPAN') {
				// Search pages use onclick="list_submit(2)", Links to the first page have no number
				const num = (li[i].getAttribute('onclick') || li[i].getAttribute('href')).match(/(?:list_submit\(|\/page\/)(\d+)/)
				page = num == null ? 1 : Number(num[1])
			}
			arr.push([value, page])
		}
		return arr
	}

	#parseCategories(htmlDoc) {
		const arr = [], li = htmlDoc.querySelectorAll('select[name="cat"] option')
		for (let i = 0; i < li.length; i++) if (li[i].value != '') arr.push({ "name": li[i].textContent.trim(), "url": 'f/cat='+li[i].value })
		return arr
	}

	#parseList(html, category) {
		const arr = {}, htmlDoc = new DOMParser().parseFromString(html, 'text/html')
		if (htmlDoc.getElementById('dle-content') == null) throw 'Site Layout is Changed, Cannot Read This Page.'
		if (category == true) arr.categories = this.#parseCategories(htmlDoc)
		const content = this.#parseCards(htmlDoc)
		if (content.length > 0) {
			arr.content = content
			arr.pagination = this.#parsePagination(htmlDoc)
		} else if (category == false) return null
		return arr
	}

	getPage(options = {page:1, random:false, pagination:true, category:false}, callback) {
		const page = options.page || 1
		const category = options.category || false
		callback = callback || null
		const url = this.baseURL+'/page/'+page+'/'

		if (callback == null) throw "You can't Set Callback as Null."
		if (typeof callback != 'function') throw "The Type of Callback Should Be a Function."

		fetch(url).then(response => {
			if (response.status != 200) {
				const index = this.#status.indexOf(response.status)
				if (index > -1) throw this.#statusMessage[index]
				else throw "Error::Code::"+response.status
			}
			return response.text()
		}).then(html => {
			const arr = this.#parseList(html, category)
			// The site no longer has a random section, but the UI still loops over it
			if (arr != null) arr.random = []
			callback(null, arr)
		}).catch(err => {
			if (err == 'TypeError: Failed to fetch') err = 'Connection Timeout, Check Internet Connection.'
			callback(err, null)
		})
	}

	getCategories(callback) {
		const url = this.baseURL+'/'
		callback = callback || null

		if (callback == null) throw "You can't Set Callback as Null."
		if (typeof callback != 'function') throw "The Type of Callback Should Be a Function."

		fetch(url).then(response => {
			if (response.status != 200) {
				const index = this.#status.indexOf(response.status)
				if (index > -1) throw this.#statusMessage[index]
				else throw "Error::Code::"+response.status
			}
			return response.text()
		}).then(html => {
			callback(null, this.#parseCategories(new DOMParser().parseFromString(html, 'text/html')))
		}).catch(err => {
			if (err == 'TypeError: Failed to fetch') err = 'Connection Timeout, Check Internet Connection.'
			callback(err, null)
		})
	}

	getCategory(name, options = {page:1, random:false, pagination:true, category:false}, callback) {
		name = name || null
		if (name == null) throw "You can't Set name to Null."
		const page = options.page || 1
		const category = options.category || false
		const url = this.baseURL+'/'+name+'/page/'+page+'/'
		callback = callback || null

		if (callback == null) throw "You can't Set Callback as Null."
		if (typeof callback != 'function') throw "The Type of Callback Should Be a Function."

		fetch(url).then(response => {
			if (response.status != 200) {
				const index = this.#status.indexOf(response.status)
				if (index > -1) throw this.#statusMessage[index]
				else throw "Error::Code::"+response.status
			}
			return response.text()
		}).then(html => {
			const arr = this.#parseList(html, category)
			// The site no longer has a random section, but the UI still loops over it
			if (arr != null) arr.random = []
			callback(null, arr)
		}).catch(err => {
			if (err == 'TypeError: Failed to fetch') err = 'Connection Timeout, Check Internet Connection.'
			callback(err, null)
		})
	}

	getComic(id, options = {related:true}, callback) {
		const related = options.related != false
		const url = this.baseURL+'/'+id
		callback = callback || null

		if (callback == null) throw "You can't Set Callback as Null."
		if (typeof callback != 'function') throw "The Type of Callback Should Be a Function."

		fetch(url).then(response => {
			if (response.status != 200) {
				const index = this.#status.indexOf(response.status)
				if (index > -1) throw this.#statusMessage[index]
				else throw "Error::Code::"+response.status
			}
			return response.text()
		}).then(html => {
			const htmlDoc = new DOMParser().parseFromString(html, 'text/html'), arr = {}
			const post = htmlDoc.querySelector('article.page')
			if (post == null) throw 'Comic Not Found.'
			arr.url = url
			arr.title = post.getElementsByTagName('h1')[0].textContent

			// Groups, Artists, Parody, Tags
			const infos = { groups: this.groupURL, artists: this.artistURL, parody: this.parodyURL, tags: this.tagURL }
			for (const name in infos) {
				const li = post.querySelectorAll(`.page__subinfo a[href*="${infos[name]}"]`)
				if (li.length == 0) continue
				arr[name] = []
				for (let i = 0; i < li.length; i++) arr[name].push({ "name": li[i].textContent, "url": li[i].getAttribute('href') })
			}

			// Images, The gallery markup depends on the age of the post
			arr.images = []
			let li = htmlDoc.querySelectorAll('.xfieldimagegallery img')
			if (li.length == 0) li = htmlDoc.querySelectorAll('.imagegall23 img')
			if (li.length == 0) li = htmlDoc.querySelectorAll('.page__text img')
			const passed = new Set()
			for (let i = 0; i < li.length; i++) {
				const thumb = this.#getThumb(li[i].getAttribute('data-src') || li[i].getAttribute('src') || '')
				if (!thumb.startsWith('/uploads/') || passed.has(thumb)) continue
				passed.add(thumb)
				arr.images.push({ "src": thumb.replace('/thumbs/', '/'), "thumb": thumb })
			}

			// Videos, Some posts have a video instead of images
			arr.videos = []
			for (const video of post.querySelectorAll('video')) {
				const source = video.hasAttribute('src') ? video : video.querySelector('source[src]')
				if (source == null) continue
				const src = source.getAttribute('src')
				if (/^https?:\/\//.test(src)) arr.videos.push(src)
				else if (/^\/[^/]/.test(src)) arr.videos.push(this.baseURL+src)
			}

			// Related
			if (related == true) {
				const cards = this.#parseCards(htmlDoc)
				if (cards.length > 0) arr.related = cards
			}

			callback(null, arr)
		}).catch(err => {
			if (err == 'TypeError: Failed to fetch') err = 'Connection Timeout, Check Internet Connection.'
			callback(err, null)
		})
	}

	getComicRelated(id, callback) {
		const url = this.baseURL+'/'+id
		callback = callback || null

		if (callback == null) throw "You can't Set Callback as Null."
		if (typeof callback != 'function') throw "The Type of Callback Should Be a Function."

		fetch(url).then(response => {
			if (response.status != 200) {
				const index = this.#status.indexOf(response.status)
				if (index > -1) throw this.#statusMessage[index]
				else throw "Error::Code::"+response.status
			}
			return response.text()
		}).then(html => {
			const arr = this.#parseCards(new DOMParser().parseFromString(html, 'text/html'))
			callback(null, arr.length > 0 ? arr : null)
		}).catch(err => {
			if (err == 'TypeError: Failed to fetch') err = 'Connection Timeout, Check Internet Connection.'
			callback(err, null)
		})
	}

	getAllTags(category = false, callback = (error = '', result = {}) => {}) {
		category = category || false
		const url = this.baseURL+'/tags/'
		callback = callback || null

		if (callback == null) throw "You can't Set Callback as Null."
		if (typeof callback != 'function') throw "The Type of Callback Should Be a Function."

		fetch(url).then(response => {
			if (response.status != 200) {
				const index = this.#status.indexOf(response.status)
				if (index > -1) throw this.#statusMessage[index]
				else throw "Error::Code::"+response.status
			}
			return response.text()
		}).then(html => {
			const arr = { tags: [] }, htmlDoc = new DOMParser().parseFromString(html, 'text/html')
			const li = htmlDoc.querySelectorAll('[class^="clouds_"] a')
			for (let i = 0; i < li.length; i++) arr.tags.push({ "name": li[i].textContent, "url": li[i].getAttribute('href') })
			if (category == true) arr.categories = this.#parseCategories(htmlDoc)
			callback(null, arr)
		}).catch(err => {
			if (err == 'TypeError: Failed to fetch') err = 'Connection Timeout, Check Internet Connection.'
			callback(err, null)
		})
	}

	getGroup(name, options = {page:1, pagination:true, category:false}, callback) {
		name = name || null
		if (name == null) throw "You can't Set name to Null."
		const page = options.page || 1
		const category = options.category || false
		const url = this.baseURL+this.groupURL+name+'/page/'+page+'/'
		callback = callback || null

		if (callback == null) throw "You can't Set Callback to Null."
		if (typeof callback != 'function') throw "The Type of Callback Should Be a Function."

		fetch(url).then(response => {
			if (response.status != 200) {
				const index = this.#status.indexOf(response.status)
				if (index > -1) throw this.#statusMessage[index]
				else throw "Error::Code::"+response.status
			}
			return response.text()
		}).then(html => {
			callback(null, this.#parseList(html, category))
		}).catch(err => {
			if (err == 'TypeError: Failed to fetch') err = 'Connection Timeout, Check Internet Connection.'
			callback(err, null)
		})
	}

	getArtist(name, options = {page:1, pagination:true, category:false}, callback) {
		name = name || null
		if (name == null) throw "You can't Set name to Null."
		const page = options.page || 1
		const category = options.category || false
		const url = this.baseURL+this.artistURL+name+'/page/'+page+'/'
		callback = callback || null

		if (callback == null) throw "You can't Set Callback as Null."
		if (typeof callback != 'function') throw "The Type of Callback Should Be a Function."

		fetch(url).then(response => {
			if (response.status != 200) {
				const index = this.#status.indexOf(response.status)
				if (index > -1) throw this.#statusMessage[index]
				else throw "Error::Code::"+response.status
			}
			return response.text()
		}).then(html => {
			callback(null, this.#parseList(html, category))
		}).catch(err => {
			if (err == 'TypeError: Failed to fetch') err = 'Connection Timeout, Check Internet Connection.'
			callback(err, null)
		})
	}

	getParody(name, options = {page:1, pagination:true, category:false}, callback) {
		name = name || null
		if (name == null) throw "You can't Set name to Null."
		const page = options.page || 1
		const category = options.category || false
		const url = this.baseURL+this.parodyURL+name+'/page/'+page+'/'
		callback = callback || null

		if (callback == null) throw "You can't Set Callback as Null."
		if (typeof callback != 'function') throw "The Type of Callback Should Be a Function."

		fetch(url).then(response => {
			if (response.status != 200) {
				const index = this.#status.indexOf(response.status)
				if (index > -1) throw this.#statusMessage[index]
				else throw "Error::Code::"+response.status
			}
			return response.text()
		}).then(html => {
			callback(null, this.#parseList(html, category))
		}).catch(err => {
			if (err == 'TypeError: Failed to fetch') err = 'Connection Timeout, Check Internet Connection.'
			callback(err, null)
		})
	}

	getTag(name, options = {page:1, pagination:true, category:false}, callback) {
		name = name || null
		if (name == null) throw "You can't Set name to Null."
		const page = options.page || 1
		const category = options.category || false
		const url = this.baseURL+this.tagURL+name+'/page/'+page+'/'
		callback = callback || null

		if (callback == null) throw "You can't Set Callback as Null."
		if (typeof callback != 'function') throw "The Type of Callback Should Be a Function."

		fetch(url).then(response => {
			if (response.status != 200) {
				const index = this.#status.indexOf(response.status)
				if (index > -1) throw this.#statusMessage[index]
				else throw "Error::Code::"+response.status
			}
			return response.text()
		}).then(html => {
			callback(null, this.#parseList(html, category))
		}).catch(err => {
			if (err == 'TypeError: Failed to fetch') err = 'Connection Timeout, Check Internet Connection.'
			callback(err, null)
		})
	}

	search(text, options = {page:1, pagination:true, category:false}, callback) {
		text = text || null
		if (text == null) throw "Text value can't Be Null."
		const page = options.page || 1
		const category = options.category || false
		callback = callback || null
		const url = this.baseURL+this.searchURL

		if (callback == null) throw "You can't Set Callback as Null."
		if (typeof callback != 'function') throw "The Type of Callback Should Be a Function."

		fetch(url, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded'
			},
			body: `do=search&subaction=search&search_start=${page}&full_search=0&result_from=${(page - 1) * 15 + 1}&story=${text}`
		}).then(response => {
			if (response.status != 200) {
				const index = this.#status.indexOf(response.status)
				if (index > -1) throw this.#statusMessage[index]
				else throw "Error::Code::"+response.status
			}
			return response.text()
		}).then(html => {
			callback(null, this.#parseList(html, category))
		}).catch(err => {
			if (err == 'TypeError: Failed to fetch') err = 'Connection Timeout, Check Internet Connection.'
			callback(err, null)
		})
	}
}