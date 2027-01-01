// Clothing pictograms a layer can wear in full screen instead of its name. Each is one line drawing on a 24 x 24 grid, drawn in the text colour.
window.layerIcons = (() => {
  const SET = {
    bra: ['Bra or bikini top', 'M4.5 3.500L5.200 9.800M19.500 3.500L18.800 9.800M3 12c0-1.500 1-2.200 2.200-2.200 3 0 5.300 1.500 6.800 4.200 1.500-2.700 3.800-4.200 6.800-4.200 1.200 0 2.200.7 2.200 2.200 0 4-2 6.300-4.800 6.300-2 0-3.500-1.100-4.200-2.600-.7 1.500-2.200 2.600-4.200 2.600C5 18.300 3 16 3 12z'],
    briefs: ['Underwear or bikini bottoms', 'M3 7h18v3.200c-4 .8-6.600 3.600-7 7.800h-4c-.4-4.200-3-7-7-7.800z'],
    swimsuit: ['Swimsuit', 'M8 2.500V7c0 2-.9 3-.9 5 0 1.600.8 2.700.3 4.700 2 .5 3.100 2.200 3.300 4.800h2.600c.2-2.600 1.300-4.300 3.300-4.800-.5-2 .3-3.100.3-4.700 0-2-.9-3-.9-5V2.500M8 6c1 2 2.400 3 4 3s3-1 4-3'],
    tank: ['Tank top', 'M7.500 3H10c0 3.200.7 5 2 5s2-1.800 2-5h2.500v4c0 2 .5 3 1.500 4v10H6V11c1-1 1.500-2 1.500-4z'],
    tshirt: ['T-shirt', 'M8.500 4L2.800 7l2 4.600 2.700-1.100V20.500h9v-10l2.700 1.100 2-4.600L15.500 4c-.5 1.500-1.800 2.400-3.500 2.400S9 5.500 8.500 4z'],
    shirt: ['Shirt or blouse', 'M9 3L5 4.800 2.500 17l3 .8L7.500 11v10h9V11l2 6.800 3-.8L19 4.800 15 3zM9 3L8.700 8 12 6.300 15.300 8 15 3M12 6.300V21M14.200 11.500h.01M14.200 15.500h.01'],
    sweater: ['Sweater', 'M8.500 3.500L5 5 2.500 17.300l3 .8L7.500 11.500v9.500h9v-9.500l2 6.600 3-.8L19 5l-3.500-1.500c-.5 1.500-1.800 2.300-3.500 2.300S9 5 8.500 3.500zM7.500 18h9M10.500 18v3M13.500 18v3'],
    hoodie: ['Hoodie', 'M8 6.500L5 7.500 2.500 18l3 .8 2-6V21.500h9v-8.700l2 6 3-.8L19 7.500l-3-1M8 7.500C7.300 4.500 9 2.500 12 2.500s4.700 2 4 5c-1 1.300-2.400 1.900-4 1.900S9 8.800 8 7.500zM11 9.500V12M13 9.500V12M9.800 21.500l.7-4.500h3l.7 4.500'],
    jacket: ['Jacket', 'M9 3L5 4.800 2.500 17l3 .8L7.500 11v9.500h9V11l2 6.800 3-.8L19 4.800 15 3M9 3L8 8.200l2 .6-.6 1.500L12 13.500l2.600-3.200-.6-1.500 2-.6L15 3zM12 13.500v7M9.500 16.500v1.500M14.500 16.500v1.500'],
    coat: ['Coat', 'M9 2.500L5.500 4 3.500 14.500l2.700.6L7.500 9.500 6 21.500h12L16.500 9.500l1.300 5.600 2.700-.6L18.500 4 15 2.500zM9 2.500l3 5.500 3-5.500M12 8v13.500M7 13.500h10'],
    dress: ['Dress', 'M8.500 2.500v4L7.500 8 9 12.500 5 21c4.500 1 9.500 1 14 0l-4-8.500L16.500 8l-1-1.500v-4M8.500 6.500C9.500 8 10.700 8.500 12 8.500s2.500-.5 3.500-2M9 12.500h6'],
    skirt: ['Skirt', 'M8 4.500h8v2.800L20 19c-5 1.700-11 1.700-16 0L8 7.300zM8 7.300h8M10.200 11l-1.200 6M13.800 11l1.200 6'],
    shorts: ['Shorts', 'M5 5h14l1.500 12.500h-7L12 11.500l-1.500 6h-7zM4.700 7.700h14.600M12 7.700v3.800'],
    pants: ['Pants or jeans', 'M7 2.500h10l1.700 19h-4.900L12 10l-1.800 11.500H5.300zM6.800 5h10.400M12 5v5'],
    leggings: ['Leggings or tights', 'M7.500 2.500h9l.6 8-1.100 8 .4 3h-2.900L12.300 10h-.6l-1.200 11.500H7.600l.4-3-1.100-8zM7.300 4.800h9.400'],
    jumpsuit: ['Jumpsuit or overalls', 'M8.500 2.500v5M15.500 2.500v5M8.500 7.500h7v4l1.500 1 .8 9h-4.300L12 15l-1.500 6.500H6.200l.8-9 1.500-1zM7 12.500h10M10.500 9.700h3'],
    stockings: ['Stockings', 'M5.500 2.500h5V6l-.7 8 .3 4.700c.1 1.700-.7 2.800-2.300 2.800H4c-1.200 0-1.300-1.500-.2-1.900L6.200 18.500 6 14 5.500 6zM5.500 5.500h5M18.500 2.500h-5V6l.7 8-.3 4.700c-.1 1.700.7 2.800 2.300 2.800H20c1.200 0 1.300-1.500.2-1.900l-2.400-1.100L18 14l.5-8zM18.500 5.500h-5'],
    socks: ['Socks', 'M9.500 3h7v9.500c0 1.300-.4 2.200-1.400 3L10 20c-1.600 1.300-3.700 1.200-4.900-.1-1.200-1.400-1-3.200.4-4.400L9.500 12zM9.500 6.200h7'],
    trainers: ['Sneakers', 'M2.500 7.500c1.600 1.200 3.400 1.200 5 0l5.500 4.700 5.500 1.300c2 .5 3 1.700 3 3.500v1.500h-19zM2.500 15.700h18.700M9.500 9.300L8.200 11M11.500 11l-1.300 1.700'],
    boots: ['Boots', 'M5.500 2.500H13V13l5 2c1.700.7 2.500 1.800 2.500 3.500V21H13l-1.500-1.500H9.500V21h-4zM5.500 5.500H13M5.500 17.500h14.700'],
    heels: ['Heels', 'M3 5.500c2.200.6 3.800 2.700 5.200 5.700 1.900 3.800 4.800 5.300 8.800 5.800 2.600.3 4.200 1 4.200 2.500h-7c-4.200 0-6.600-3-8.600-7V19.500H4.200c.3-5-.2-9.500-1.200-14z'],
    hat: ['Hat', 'M2.500 16c2.500 3 16.500 3 19 0-1.200-1.300-2.700-2-4.700-2.200L15.500 7.200C15 5 9 5 8.500 7.200L7.200 13.800c-2 .2-3.500.9-4.700 2.200zM7.200 13.800c2.500 1.100 7.100 1.100 9.600 0'],
    cap: ['Cap', 'M3.500 15.500c0-5.300 3-8.500 7.500-8.500s7.500 3.200 7.500 8.500zM11 7V5.700M9 15.500c3-1.300 6.500-1.300 9.500 0 1.700.5 2.800 1.300 3.300 2.700-4-1.200-8.300-1.300-12.800-.4z'],
    glasses: ['Glasses', 'M3 14a3.600 3.600 0 1 0 7.200 0a3.600 3.600 0 1 0-7.200 0M13.800 14a3.600 3.600 0 1 0 7.200 0a3.600 3.600 0 1 0-7.200 0M10.200 13.300c1-.9 2.600-.9 3.600 0M3 13.500L5 7.500h1.500M21 13.500L19 7.500h-1.500'],
    headphones: ['Headphones', 'M4 15v-3a8 8 0 0 1 16 0v3M4 14h2.200c.7 0 1.300.6 1.300 1.300v4.400c0 .7-.6 1.300-1.300 1.300h-.7c-1.400 0-2.500-1.100-2.500-2.500V15c0-.6.4-1 1-1zM20 14h-2.200c-.7 0-1.300.6-1.300 1.300v4.400c0 .7.6 1.300 1.300 1.300h.7c1.400 0 2.500-1.100 2.500-2.500V15c0-.6-.4-1-1-1z'],
    scarf: ['Scarf', 'M7 3.500c3-1.300 7-1.300 10 0 1.700 1.500 1.800 3.700.5 5.200C14.500 11 9.500 11 6.500 8.700 5.200 7.200 5.300 5 7 3.500zM7 3.500c1.500 1.800 8.500 1.800 10 0M8 9.700L5.500 20h5L12 10.400M12 10.400l2.500 11h4.500L16 9.700M6.200 17.300h5M13.800 18.500h4.500'],
    gloves: ['Gloves', 'M8 21.500V16l-3.300-4.700c-.7-1.200.9-2.300 1.900-1.300L8.500 12V6c0-1.600 2.100-1.600 2.100 0V4.300c0-1.600 2.100-1.600 2.100 0V5.500c0-1.600 2.100-1.600 2.100 0v2.200c0-1.500 2.100-1.500 2.100 0v8.100L16 18v3.500zM8 18h8M10.600 6v4.500M12.700 5.500v5M14.800 7.500v3'],
    belt: ['Belt', 'M8.500 9H2v6h6.500M15 9h7v6h-7M8.500 7.500H15v9H8.500zM11.500 12H15M18.500 12h.01'],
    tie: ['Tie', 'M9.500 2.500h5L13.500 7l2.500 10.500-4 4-4-4L10.500 7zM10.500 7h3'],
    necklace: ['Necklace', 'M5 2.500c0 7.500 3 11.500 7 12.500 4-1 7-5 7-12.500M9.500 17.700a2.500 2.500 0 1 0 5 0a2.500 2.500 0 1 0-5 0'],
    earrings: ['Earrings', 'M7 3v4.500M7 7.500l-2.800 6a3.100 3.100 0 1 0 5.600 0zM17 3v4.500M17 7.500l-2.800 6a3.100 3.100 0 1 0 5.600 0z'],
    watch: ['Watch', 'M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0M9 8l.5-5.500h5L15 8M9 16l.5 5.500h5L15 16M12 9.500V12l1.700 1'],
    purse: ['Purse', 'M4 10.500h16c.8 0 1.300.6 1.200 1.400l-1 7.700c-.1.800-.7 1.400-1.500 1.400H5.300c-.8 0-1.400-.6-1.500-1.400l-1-7.700c-.1-.8.4-1.400 1.200-1.400zM6.200 10.500C6.200 5.200 8.600 2.500 12 2.500s5.800 2.700 5.800 8M3 12.500c1.700 2.400 4.500 3.600 7.500 3.700M21 12.500c-1.700 2.400-4.500 3.600-7.500 3.700M10.500 14.600h3v3.200h-3z'],
    bag: ['Bag', 'M5 9.500h14L20.500 20.500h-17zM8.500 12.500V7a3.500 3.500 0 0 1 7 0v5.500']
  };
  const FIGURE = 'M9.700 3.900a2.300 2.300 0 1 0 4.600 0a2.300 2.300 0 1 0-4.600 0M9.200 8h5.600a2.600 2.600 0 0 1 2.600 2.600v4.900h-2.400V22H9v-6.500H6.600v-4.900A2.600 2.600 0 0 1 9.200 8zM12 17.500V22';
  const draw = d => { const n = 'http://www.w3.org/2000/svg', s = document.createElementNS(n, 'svg'), p = document.createElementNS(n, 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ico'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', d); s.append(p); return s; };
  // everyday names for each, singular. The last clothing word in a name wins, so a denim jacket is a jacket and a shirt dress is a dress
  const WORDS = {
    bra: 'bra,bralette,brassiere,bikini,bikini top,swim top,bandeau,lingerie,corset,bustier',
    briefs: 'brief,panty,pantie,knicker,underwear,undies,underpant,thong,g string,gstring,boxer,boxer short,bikini bottom,bikini brief,swim bottom,panty brief,boyshort,boy short',
    swimsuit: 'swimsuit,swim suit,swimwear,swimming costume,bathing suit,one piece,bodysuit,body suit,leotard,monokini,teddy',
    tank: 'tank,tank top,vest,vest top,singlet,camisole,cami,cami top,crop top,halter,halter top,halterneck,tube top,sleeveless top',
    tshirt: 'tshirt,t shirt,tee,tee shirt,top,polo,polo shirt,jersey',
    shirt: 'shirt,blouse,button up,button down,button down shirt,flannel,tunic',
    sweater: 'sweater,jumper,pullover,cardigan,cardi,knit,knitwear,turtleneck,turtle neck,roll neck,sweatshirt,sweat shirt,fleece',
    hoodie: 'hoodie,hoody',
    jacket: 'jacket,blazer,bomber,puffer,windbreaker,anorak,gilet,waistcoat,suit,suit jacket,tuxedo',
    coat: 'coat,overcoat,raincoat,trench,trenchcoat,parka,peacoat,robe,bathrobe,dressing gown,kimono',
    dress: 'dress,gown,sundress,minidress,nightdress,nightgown,nightie,negligee,chemise,slip,frock',
    skirt: 'skirt,miniskirt,mini,kilt,sarong,tutu',
    shorts: 'short,hotpant,hot pant,trunk,swimming trunk,swim short,bermuda',
    pants: 'pant,trouser,jean,denim,chino,slack,jogger,sweatpant,sweat pant,track pant,cargo,corduroy,cord,capri,culotte,pyjama,pajama',
    leggings: 'legging,tight,jegging,yoga pant',
    jumpsuit: 'jumpsuit,jump suit,overall,dungaree,romper,playsuit,catsuit,onesie',
    stockings: 'stocking,pantyhose,hosiery,hose,nylon,fishnet,hold up,thigh high,garter,suspender',
    socks: 'sock,knee high,knee sock,leg warmer',
    trainers: 'sneaker,trainer,shoe,runner,running shoe,loafer,brogue,oxford,flat,slipper,converse,footwear,kick',
    boots: 'boot,bootie,booty,wellie,welly,wellington',
    heels: 'heel,high heel,stiletto,pump,sandal,wedge,mule,platform',
    hat: 'hat,fedora,sunhat,beanie,beret,bonnet,cowboy hat',
    cap: 'cap,baseball cap,snapback,visor',
    glasses: 'glasses,sunglasses,eyeglasses,spec,spectacle,shade,sunnies',
    headphones: 'headphone,head phone,earphone,earbud,ear bud,airpod,air pod,headset,earmuff,ear muff',
    scarf: 'scarf,scarves,shawl,pashmina,bandana,wrap,snood',
    gloves: 'glove,mitten,mitt',
    belt: 'belt,waistband',
    tie: 'tie,necktie,bow tie,bowtie,cravat',
    necklace: 'necklace,pendant,chain,choker,locket,jewellery,jewelry',
    earrings: 'earring,ear ring,hoop,stud',
    watch: 'watch,wristwatch',
    purse: 'purse,handbag,hand bag,clutch,clutch bag,shoulder bag,crossbody',
    bag: 'bag,tote,tote bag,satchel,backpack,back pack,rucksack'
  };
  const one = w => /ss$/.test(w) ? w : /(ss|x|ch|sh)es$/.test(w) ? w.slice(0, -2) : /ies$/.test(w) && w.length > 4 ? w.slice(0, -3) + 'y' : w.replace(/s$/, ''), plainWords = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/['’]s?\b/g, '').split(/[^a-z]+/).filter(Boolean).map(one), book = new Map();
  for (const k in WORDS) for (const w of WORDS[k].split(',')) book.set(plainWords(w).join(' '), k);
  function guess(name) { // the pictogram a layer's own name asks for, or null
    for (const part of String(name || '').split(/\b(?:with|and|over|under|on)\b|[&+,/(]/i)) { const w = plainWords(part); if (w.at(-1) === 'layer' && w.at(-2) === 'top') continue; if (w.at(-1) === 'layer') w.pop(); for (let e = w.length; e > 0; e--) for (let n = Math.min(3, e); n > 0; n--) { const k = book.get(w.slice(e - n, e).join(' ')); if (k) return k; } } return null;
  }
  function find(text) { // pictograms for what has been typed so far: every typed word must begin a word of the label or of one everyday name
    const q = plainWords(text), raw = String(text).toLowerCase().split(/[^a-z]+/).filter(Boolean); if (!raw.length) return null;
    const fits = t => { const w = [...t.toLowerCase().split(/[^a-z]+/), ...plainWords(t)]; return raw.every((r, n) => w.some(x => x.startsWith(r) || (q[n] && x.startsWith(q[n])))); };
    return Object.keys(SET).filter(k => fits(SET[k][0]) || WORDS[k].split(',').some(fits));
  }
  const has = k => typeof k === 'string' && Object.hasOwn(SET, k);
  return { keys: Object.keys(SET), has, guess, find, of: p => has(p.icon) ? p.icon : p.icon === 'none' ? null : guess(p.name), name: k => has(k) ? SET[k][0] : '', svg: k => has(k) ? draw(SET[k][1]) : null, bare: () => draw(FIGURE),
    dressed: () => { const s = draw(FIGURE), p = document.createElementNS(s.namespaceURI, 'path'); p.setAttribute('d', 'M6.600 12.300v-1.700A2.600 2.600 0 0 1 9.200 8h5.600a2.600 2.600 0 0 1 2.600 2.600v1.700H15v1.900H9v-1.900zM9 15.700h6v4.800h-2.500V18h-1v2.500H9z'); p.setAttribute('fill', 'currentColor'); p.setAttribute('stroke', 'none'); s.append(p); return s; }, // the same figure in solid clothes
    fill: () => draw('M14 4h6v6M20 4l-6.500 6.500M10 20H4v-6M4 20l6.500-6.500'), fit: () => draw('M19.500 10.500h-6v-6M13.500 10.500L20 4M4.500 13.500h6v6M10.500 13.500L4 20') };
})();
