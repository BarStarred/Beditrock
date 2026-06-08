/* eslint-env worker, es2022 */
/* jshint esversion: 11, worker: true */
/* global FS, HEAPU8, fflate, importScripts */

// --- 1. WASM ENGINE CONFIGURATION ---
self.Module = {
    locateFile: function(path) {
        if (path.endsWith('.wasm')) {
            return 'bedrock_db.wasm';
        }
        return path;
    },
    onRuntimeInitialized: function() {
        safeSend('STATUS', 'WASM LevelDB Engine Online.', 'success');
        safeSend('ENGINE_READY', true);
    }
};

// Import dependencies
importScripts('bedrock_db.js');
importScripts('https://unpkg.com/fflate@0.8.2');
// Note: We will import nbtify later when we build the parser.

// --- 2. HYBRID STATE MANAGER (RAM PROTECTION) ---
// We strictly hold ONLY the edits in active memory. 
// The heavy 50MB+ world data will be parked safely outside of the active thread.
self.patchLedger = new Map();

// --- 3. STRICT DATA BOUNDARY (THE SANITIZER) ---
// This acts as a firewall. It guarantees the UI only ever receives standard 
// JavaScript primitives (Numbers, Strings) and strips away Bedrock objects.
function sanitizeForUI(payload) {
    if (payload === null || payload === undefined) return payload;
    if (typeof payload === 'bigint') return payload.toString();
    if (typeof payload !== 'object') return payload;
    
    // FIX: Safely unwrap nbtify primitive wrappers (String, Number) without needing a .value check
    if (typeof payload.valueOf === 'function') {
        let unwrapped = payload.valueOf();
        if (typeof unwrapped === 'bigint') return unwrapped.toString();
        if (typeof unwrapped !== 'object') return unwrapped;
    }
    
    // FIX: Catch explicit Bedrock NBT objects formatted as { type: 'byte', value: 0 }
    if (payload.type !== undefined && payload.value !== undefined && Object.keys(payload).length <= 2) {
        return sanitizeForUI(payload.value);
    }
    
    // FAST-PATH BYPASS: Do not recursively iterate over raw binary buffers (like our RGBA Map arrays)!
    // This prevents massive stack overflows and memory locks on mobile hardware.
    if (ArrayBuffer.isView(payload)) {
        return payload;
    }
    
    // Recursively clone arrays safely
    if (Array.isArray(payload)) {
        return payload.map(item => sanitizeForUI(item));
    }
    
    // Recursively clone objects safely without stringifying
    const res = {};
    for (const key in payload) {
        res[key] = sanitizeForUI(payload[key]);
    }
    return res;
}



// Unified communication pipe
function safeSend(type, payload, level = 'info') {
    postMessage({ type: type, payload: sanitizeForUI(payload), level: level });
}

// --- 4. MAIN MESSAGE ROUTER ---
onmessage = async function(e) {
    const { type, payload } = e.data;
    
    if (type === 'PING') {
        safeSend('STATUS', 'Worker boundary firewall is active.', 'success');
    }
    else if (type === 'ABORT_CACHE') {
        self.abortCache = true;
    }
    else if (type === 'PRECACHE_ASSETS') {
        self.abortCache = false;
        safeSend('STATUS', 'Worker thread beginning asset pre-cache...', 'info');
        (async () => {
            try {
                const cache = await caches.open('mc-hybrid-assets-v1');
                const baseUrl = 'https://assets.mcasset.cloud/1.20.4/assets/minecraft/textures';
                const { dict, meta } = payload;
                const urlsToCache = new Set();
                
                // Core UI Assets
                urlsToCache.add(`${baseUrl}/item/barrier.png`);
                urlsToCache.add(`${baseUrl}/particle/note.png`);
                urlsToCache.add(`${baseUrl}/item/goat_horn.png`);
                urlsToCache.add(`${baseUrl}/block/grass_block_side.png`);
                urlsToCache.add(`${baseUrl}/item/firework_rocket.png`);
                
                const BEDROCK_TO_JAVA_MAP = {
                    'bucketaxolotl': 'axolotl_bucket',
                    'bucketcustomfish': 'tropical_fish_bucket',
                    'bucketfish': 'cod_bucket',
                    'bucketlava': 'lava_bucket',
                    'bucketpowdersnow': 'powder_snow_bucket',
                    'bucketpuffer': 'pufferfish_bucket',
                    'bucketsalmon': 'salmon_bucket',
                    'buckettadpole': 'tadpole_bucket',
                    'buckettropical': 'tropical_fish_bucket',
                    'bucketwater': 'water_bucket',
                    'gold_sword': 'golden_sword',
                    'gold_pickaxe': 'golden_pickaxe',
                    'gold_axe': 'golden_axe',
                    'gold_shovel': 'golden_shovel',
                    'gold_hoe': 'golden_hoe',
                    'gold_helmet': 'golden_helmet',
                    'gold_chestplate': 'golden_chestplate',
                    'gold_leggings': 'golden_leggings',
                    'gold_boots': 'golden_boots',
                    'appleenchanted': 'enchanted_golden_apple',
                    'noteblock': 'note_block',
                    'waterlily': 'lily_pad',
                    'melon_block': 'melon',
                    'brick_block': 'bricks',
                    'snow_layer': 'snow',
                    'slime': 'slime_block',
                    'lit_pumpkin': 'jack_o_lantern',
                    'mob_spawner': 'spawner',
                    'portal': 'nether_portal',
                    'lit_redstone_lamp': 'redstone_lamp',
                    'magma': 'magma_block',
                    'hardened_clay': 'terracotta',
                    'stained_hardened_clay': 'terracotta',
                    'tallgrass': 'grass',
                    'wooden_door': 'oak_door',
                    'leaves2': 'leaves',
                    'log2': 'log'
                };
                
                // Map the dictionary to URLs
                for (const id of dict) {
                    let cleanName = id.replace('minecraft:', '');
                    if (BEDROCK_TO_JAVA_MAP[cleanName]) cleanName = BEDROCK_TO_JAVA_MAP[cleanName];
                    const assetType = meta[id] || 'item';
                    if (assetType === 'block') {
                        urlsToCache.add(`${baseUrl}/block/${cleanName}.png`);
                        urlsToCache.add(`${baseUrl}/block/${cleanName}_top.png`);
                        urlsToCache.add(`${baseUrl}/block/${cleanName}_side.png`);
                    } else if (['item', 'potion', 'bundle', 'horn', 'fireworks', 'firework_star', 'barrier'].includes(assetType)) {
                        urlsToCache.add(`${baseUrl}/item/${cleanName}.png`);
                    }
                }
                
                const urlArray = Array.from(urlsToCache).filter(url => !url.includes('undefined'));
                const total = urlArray.length;
                let completed = 0;
                
                // Download in chunks of 20 to avoid overwhelming the browser's network stack
                const chunkSize = 20;
                for (let i = 0; i < total; i += chunkSize) {
                    if (self.abortCache) {
                        safeSend('STATUS', 'Asset caching aborted by user.', 'warn');
                        break;
                    }
                    const chunk = urlArray.slice(i, i + chunkSize);
                    await Promise.all(chunk.map(async (url) => {
                        try {
                            const res = await fetch(url, { mode: 'cors' });
                            if (res.ok) {
                                const blob = await res.blob();
                                console.log(`[Worker] SUCCESS: Fetched ${url.split('/').pop()} | Size: ${blob.size} bytes`);
                                postMessage({ type: 'CACHE_BLOB_READY', payload: { url: url, blob: blob } });
                            } else {
                                console.error(`[Worker] HTTP ${res.status} FAILED: ${url}`);
                            }
                        } catch (e) {
                            console.error(`[Worker] NETWORK/CORS ERROR fetching: ${url}`, e);
                        }
                        completed++;
                    }));
                    
                    
                    
                    // Stream micro-progress telemetry back to the main thread
                    postMessage({
                        type: 'PRECACHE_PROGRESS',
                        payload: { completed, total, current: chunk[0].split('/').pop() }
                    });
                }
                
                safeSend('STATUS', 'Asset pre-caching complete.', 'success');
                postMessage({ type: 'CACHE_READY' });
            } catch (err) {
                safeSend('STATUS', `Caching failed: ${err.message}`, 'warn');
                postMessage({ type: 'CACHE_READY' }); // Unblock the UI even if it fails
            }
        })();
    }
    else if (type === 'SWAP_SLOTS') {
        const { playerId, srcSlot, srcType, tgtSlot, tgtType } = payload;
        const player = parsedPlayers.find(p => p.id === playerId);
        if (player) {
            const nbt = player.data;
            const getList = (name) => nbt[name] || (nbt.data && nbt.data[name]) || (nbt.value && nbt.value[name]);
            let srcList = getList(srcType),
                tgtList = getList(tgtType);
            
            if (srcList && tgtList) {
                let srcItemRef = null,
                    tgtItemRef = null;
                let srcItemIndex = -1,
                    tgtItemIndex = -1;
                
                if (srcType === 'Inventory') {
                    srcItemIndex = srcList.findIndex(i => (i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : i.Slot) === srcSlot);
                    if (srcItemIndex > -1) srcItemRef = srcList[srcItemIndex];
                } else {
                    srcItemRef = srcList[srcSlot];
                    if (srcItemRef && (!srcItemRef.Name || srcItemRef.Name === "")) srcItemRef = null;
                }
                
                if (tgtType === 'Inventory') {
                    tgtItemIndex = tgtList.findIndex(i => (i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : i.Slot) === tgtSlot);
                    if (tgtItemIndex > -1) tgtItemRef = tgtList[tgtItemIndex];
                } else {
                    tgtItemRef = tgtList[tgtSlot];
                    if (tgtItemRef && (!tgtItemRef.Name || tgtItemRef.Name === "")) tgtItemRef = null;
                }
                
                // Memory Reference Swap for Exporter
                if (tgtItemRef) {
                    if (srcType === 'Inventory') tgtItemRef.Slot = srcSlot;
                    else delete tgtItemRef.Slot;
                    if (tgtType === 'Inventory') srcItemRef.Slot = tgtSlot;
                    else delete srcItemRef.Slot;
                    if (srcType === 'Inventory') srcList[srcItemIndex] = tgtItemRef;
                    else srcList[srcSlot] = tgtItemRef;
                    if (tgtType === 'Inventory') tgtList[tgtItemIndex] = srcItemRef;
                    else tgtList[tgtSlot] = srcItemRef;
                } else if (srcItemRef) {
                    if (srcType === 'Inventory') srcList.splice(srcItemIndex, 1);
                    else srcList[srcSlot] = {};
                    if (tgtType === 'Inventory') { srcItemRef.Slot = tgtSlot;
                        tgtList.push(srcItemRef); }
                    else { delete srcItemRef.Slot;
                        tgtList[tgtSlot] = srcItemRef; }
                }
            }
        }
    }
    else if (type === 'NESTED_DROP') {
        const { playerId, srcSlot, srcType, tgtSlot, tgtType, nextSlot } = payload;
        const player = parsedPlayers.find(p => p.id === playerId);
        if (player) {
            const nbt = player.data;
            const getList = (name) => nbt[name] || (nbt.data && nbt.data[name]) || (nbt.value && nbt.value[name]);
            let srcList = getList(srcType),
                tgtList = getList(tgtType);
            
            if (srcList && tgtList) {
                let srcItemRef = null,
                    tgtItemRef = null;
                let srcItemIndex = -1,
                    tgtItemIndex = -1;
                
                // Locate Source
                if (srcType === 'Inventory') {
                    srcItemIndex = srcList.findIndex(i => (i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : i.Slot) === srcSlot);
                    if (srcItemIndex > -1) srcItemRef = srcList[srcItemIndex];
                } else {
                    srcItemRef = srcList[srcSlot];
                }
                
                // Locate Target Container
                if (tgtType === 'Inventory') {
                    tgtItemIndex = tgtList.findIndex(i => (i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : i.Slot) === tgtSlot);
                    if (tgtItemIndex > -1) tgtItemRef = tgtList[tgtItemIndex];
                } else {
                    tgtItemRef = tgtList[tgtSlot];
                }
                
                // Execute Insert
                if (srcItemRef && tgtItemRef) {
                    if (!tgtItemRef.tag) tgtItemRef.tag = {};
                    if (!tgtItemRef.tag.Items) tgtItemRef.tag.Items = [];
                    
                    let innerItems = tgtItemRef.tag.Items.valueOf ? tgtItemRef.tag.Items.valueOf() : tgtItemRef.tag.Items;
                    
                    if (srcType === 'Inventory') srcList.splice(srcItemIndex, 1);
                    else srcList[srcSlot] = {};
                    
                    // Force the new slot index to be an NBT Byte to prevent world corruption
                    const makeByte = (val) => self.NBT.Byte ? new self.NBT.Byte(val) : (self.NBT.Int8 ? new self.NBT.Int8(val) : val);
                    srcItemRef.Slot = makeByte(nextSlot);
                    
                    innerItems.push(srcItemRef);
                    tgtItemRef.tag.Items = innerItems;
                }
            }
        }
    }
    
    else if (type === 'CLEAR_SLOTS') {
        const { playerId, typesToClear } = payload;
        const player = parsedPlayers.find(p => p.id === playerId);
        if (player) {
            const nbt = player.data;
            const getList = (name) => nbt[name] || (nbt.data && nbt.data[name]) || (nbt.value && nbt.value[name]);
            
            typesToClear.forEach(tgtType => {
                if (tgtType === 'Hotbar') {
                    let list = getList('Inventory');
                    if (list) {
                        if (list.valueOf) list = list.valueOf();
                        const remaining = list.filter(i => (i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : i.Slot) > 8);
                        list.length = 0;
                        remaining.forEach(i => list.push(i));
                    }
                } else if (tgtType === 'Inventory') {
                    let list = getList('Inventory');
                    if (list) {
                        if (list.valueOf) list = list.valueOf();
                        const remaining = list.filter(i => (i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : i.Slot) <= 8);
                        list.length = 0;
                        remaining.forEach(i => list.push(i));
                    }
                } else {
                    let list = getList(tgtType);
                    if (list) {
                        if (list.valueOf) list = list.valueOf();
                        list.length = 0;
                    }
                }
            });
        }
    }
    
    else if (type === 'EXTRACT_ITEMS') {
        const { playerId } = payload;
        const player = parsedPlayers.find(p => p.id === playerId);
        if (player) {
            const nbt = player.data;
            const getList = (name) => nbt[name] || (nbt.data && nbt.data[name]) || (nbt.value && nbt.value[name]);
            let invList = getList('Inventory');
            
            if (invList) {
                if (invList.valueOf) invList = invList.valueOf();
                
                const getExactName = (item) => {
                    let n = item.Name && item.Name.valueOf ? item.Name.valueOf() : (item.Name || '');
                    return n.replace('minecraft:', '').toLowerCase();
                };
                const isContainer = (n) => n.startsWith('shulkerbox') || n.endsWith('bundle');
                
                const containers = [];
                const looseItems = [];
                
                invList.forEach(item => {
                    const name = getExactName(item);
                    if (!name) return; // IGNORE ghost/empty slots!
                    
                    if (isContainer(name)) {
                        containers.push(item);
                    } else {
                        looseItems.push(item);
                    }
                });
                
                if (looseItems.length > 0) {
                    const containerSlots = containers.map(c => c.Slot && c.Slot.valueOf ? c.Slot.valueOf() : (c.Slot || 0));
                    const availableSlots = [];
                    for (let i = 0; i < 36; i++) {
                        if (!containerSlots.includes(i)) availableSlots.push(i);
                    }
                    
                    const newShulkers = [];
                    
                    const makeByte = (val) => self.NBT.Byte ? new self.NBT.Byte(val) : (self.NBT.Int8 ? new self.NBT.Int8(val) : val);
                    const makeShort = (val) => self.NBT.Short ? new self.NBT.Short(val) : (self.NBT.Int16 ? new self.NBT.Int16(val) : val);
                    const makeString = (val) => self.NBT.String ? new self.NBT.String(val) : val;
                    
                    for (let i = 0; i < looseItems.length; i += 27) {
                        const chunk = looseItems.slice(i, i + 27);
                        chunk.forEach((item, index) => item.Slot = makeByte(index));
                        
                        const shulker = {
                            Count: makeByte(1),
                            Damage: makeShort(0),
                            Name: makeString('minecraft:undyed_shulker_box'),
                            Slot: makeByte(availableSlots[newShulkers.length]),
                            WasPickedUp: makeByte(0),
                            tag: {
                                Items: chunk
                            }
                        };
                        newShulkers.push(shulker);
                    }
                    
                    invList.length = 0;
                    containers.forEach(c => invList.push(c));
                    newShulkers.forEach(s => invList.push(s));
                }
            }
        }
    }
    
    else if (type === 'SORT_ITEMS') {
        const { playerId, sortMode } = payload;
        const player = parsedPlayers.find(p => p.id === playerId);
        if (player) {
            const nbt = player.data;
            const getList = (name) => nbt[name] || (nbt.data && nbt.data[name]) || (nbt.value && nbt.value[name]);
            let invList = getList('Inventory');
            
            if (invList) {
                if (invList.valueOf) invList = invList.valueOf();
                const hotbar = [];
                const mainItems = [];
                
                invList.forEach(item => {
                    const name = item.Name && item.Name.valueOf ? item.Name.valueOf() : item.Name;
                    if (!name) return;
                    let slot = item.Slot && item.Slot.valueOf ? item.Slot.valueOf() : item.Slot;
                    if (slot <= 8) hotbar.push(item);
                    else mainItems.push(item);
                });
                
                const groups = {};
                mainItems.forEach(item => {
                    const name = (item.Name && item.Name.valueOf ? item.Name.valueOf() : item.Name).replace('minecraft:', '');
                    const dmg = item.Damage && item.Damage.valueOf ? item.Damage.valueOf() : (item.Damage || 0);
                    
                    let tagStr = '';
                    if (item.tag) {
                        tagStr = JSON.stringify(item.tag, (k, v) => {
                            let val = (v && v.valueOf ? v.valueOf() : v);
                            // Strip the empty potion array artifact left by the editor
                            if (k === 'custom_potion_effects' && Array.isArray(val) && val.length === 0) return undefined;
                            return val;
                        });
                        // Normalize empty objects to perfectly match game-native items
                        if (tagStr === '{}') tagStr = '';
                    }
                    
                    const key = `${name}_${dmg}_${tagStr}`;
                    if (!groups[key]) groups[key] = { name, refs: [], totalCount: 0 };
                    
                    const c = item.Count && item.Count.valueOf ? item.Count.valueOf() : (item.Count || 1);
                    groups[key].refs.push(item);
                    groups[key].totalCount += c;
                });
                
                const getOverflowCap = (n) => {
                    const clean = n.toLowerCase();
                    if (clean.match(/(sword|pickaxe|axe|shovel|hoe|helmet|chestplate|leggings|boots|potion|minecart|boat|shulker|bed|book|saddle|armor|bow|shield|elytra|trident|bundle)/)) return 2;
                    if (clean.match(/(egg|pearl|snowball|sign|bucket|honey_bottle|banner)/)) return 31;
                    return 127;
                };
                
                let sortedKeys = Object.keys(groups);
                sortedKeys.sort((a, b) => groups[a].name.localeCompare(groups[b].name));
                
                const condensedItems = [];
                let currentSlot = 9;
                const makeByte = (val) => self.NBT.Byte ? new self.NBT.Byte(val) : (self.NBT.Int8 ? new self.NBT.Int8(val) : val);
                
                sortedKeys.forEach(k => {
                    const g = groups[k];
                    const cap = getOverflowCap(g.name);
                    let remaining = g.totalCount;
                    
                    while (remaining > 0 && currentSlot <= 35) {
                        const take = Math.min(remaining, cap);
                        remaining -= take;
                        
                        let reusedItem = g.refs.pop() || JSON.parse(JSON.stringify(condensedItems[condensedItems.length - 1]));
                        // Inject safe byte tags!
                        reusedItem.Count = makeByte(take);
                        reusedItem.Slot = makeByte(currentSlot++);
                        condensedItems.push(reusedItem);
                    }
                });
                
                invList.length = 0;
                hotbar.forEach(i => invList.push(i));
                condensedItems.forEach(i => invList.push(i));
            }
        }
    }
    
    else if (type === 'UPDATE_ITEM') {
        try {
            const {
                playerId,
                slot,
                newId,
                newCount,
                newDamage,
                containerType,
                newCustomName,
                newLore,
                newEnchants,
                ruleUnbreakable,
                ruleKeepOnDeath,
                ruleItemLock,
                trimPattern,
                trimMaterial,
                customColorInt,
                newCanPlaceOn,
                newCanDestroy,
                signFrontText,
                signBackText,
                bookTitle,
                bookAuthor,
                bookPages,
                customPotionEffects,
                bannerPatterns,
                fireworksPayload,
                instrumentTag,
                nestedItemsPayload,
                entityVariant,
                newRepairCost,
                stewEffectsPayload,
                spawnerPayload,
                shieldBaseColor,
                lootPayload,
                mapPayload
            } = payload;
            
            
            
            
            
            
            const players = self.patchLedger.get('players');
            if (!players) return;
            
            const player = players.find(p => p.id === playerId);
            if (!player) return;
            
            const nbt = player.data;
            let targetList = nbt[containerType];
            if (!targetList && nbt.data) targetList = nbt.data[containerType];
            if (!targetList && nbt.value) targetList = nbt.value[containerType];
            
            const makeByte = (val) => self.NBT.Byte ? new self.NBT.Byte(val) : (self.NBT.Int8 ? new self.NBT.Int8(val) : val);
            const makeShort = (val) => self.NBT.Short ? new self.NBT.Short(val) : (self.NBT.Int16 ? new self.NBT.Int16(val) : val);
            const makeInt = (val) => self.NBT.Int ? new self.NBT.Int(val) : (self.NBT.Int32 ? new self.NBT.Int32(val) : val);
            const makeString = (val) => self.NBT.String ? new self.NBT.String(val) : val;
            
            
            const generateEmptyItem = (s) => ({
                Count: makeByte(0),
                Damage: makeShort(0),
                Name: makeString(''),
                WasPickedUp: makeByte(0)
            });
            
            // Initialize missing lists based on strict Bedrock lengths
            if (!targetList) {
                targetList = containerType === 'Inventory' ? [] : (containerType === 'Armor' ? [generateEmptyItem(0), generateEmptyItem(1), generateEmptyItem(2), generateEmptyItem(3)] : [generateEmptyItem(0)]);
                if (nbt.data) nbt.data[containerType] = targetList;
                else nbt[containerType] = targetList;
            }
            
            let existingItem = null;
            if (containerType === 'Inventory') {
                existingItem = targetList.find(item => (item.Slot && item.Slot.valueOf ? item.Slot.valueOf() : item.Slot) === slot);
            } else {
                existingItem = targetList[slot];
                if (!existingItem || Object.keys(existingItem).length === 0) {
                    existingItem = generateEmptyItem(slot);
                    targetList[slot] = existingItem;
                }
            }
            
            if (newId === '') {
                if (containerType === 'Inventory') {
                    const idx = targetList.findIndex(item => (item.Slot && item.Slot.valueOf ? item.Slot.valueOf() : item.Slot) === slot);
                    if (idx > -1) targetList.splice(idx, 1);
                } else {
                    targetList[slot] = generateEmptyItem(slot);
                }
                safeSend('STATUS', `Removed item from [${containerType}] slot ${slot}`, 'info');
            } else {
                // --- MISSING ITEM CREATOR RESTORED ---
                if (containerType === 'Inventory' && !existingItem) {
                    // Generate a valid base object so the code has something to write to!
                    existingItem = { Slot: makeByte(slot) };
                    targetList.push(existingItem);
                }
                
                
                const oldId = existingItem && existingItem.Name && existingItem.Name.valueOf ? existingItem.Name.valueOf() : existingItem.Name;
                
                if (existingItem.Name != null && existingItem.Name.constructor && existingItem.Name.constructor.name !== 'String') {
                    existingItem.Name = new existingItem.Name.constructor(newId);
                } else {
                    existingItem.Name = makeString(newId);
                }
                
                if (existingItem.Count != null && existingItem.Count.constructor && existingItem.Count.constructor.name !== 'Number') {
                    existingItem.Count = new existingItem.Count.constructor(newCount);
                } else {
                    existingItem.Count = makeByte(newCount);
                }
                
                if (oldId !== newId) {
                    delete existingItem.Block;
                    delete existingItem.tag;
                }
                
                if (existingItem.Damage != null && existingItem.Damage.constructor && existingItem.Damage.constructor.name !== 'Number') {
                    existingItem.Damage = new existingItem.Damage.constructor(newDamage);
                } else {
                    existingItem.Damage = makeShort(newDamage);
                }
                
                // Repair Cost Module
                if (newRepairCost !== undefined) {
                    if (newRepairCost !== "") {
                        if (!existingItem.tag) existingItem.tag = {};
                        const numCast = Number(newRepairCost);
                        
                        if (isNaN(numCast)) {
                            // If you typed text, bypass Bedrock's INT requirement to forcefully inject a STRING!
                            existingItem.tag.RepairCost = makeString(newRepairCost);
                        } else {
                            // Preserve the strict Bedrock TAG_Int prototype to prevent TAG_Byte downgrades!
                            if (existingItem.tag.RepairCost != null && existingItem.tag.RepairCost.constructor && existingItem.tag.RepairCost.constructor.name !== 'Number' && existingItem.tag.RepairCost.constructor.name !== 'String') {
                                existingItem.tag.RepairCost = new existingItem.tag.RepairCost.constructor(numCast);
                            } else {
                                existingItem.tag.RepairCost = makeInt(numCast);
                            }
                        }
                    } else if (existingItem.tag && existingItem.tag.RepairCost !== undefined) {
                        delete existingItem.tag.RepairCost;
                    }
                }
                
                
                // Deep NBT Tag Assembly (Custom Names, Lore & Enchants)
                if (newCustomName !== "" || (newLore && newLore.length > 0) || (newEnchants && newEnchants.length > 0)) {
                    if (!existingItem.tag) existingItem.tag = {};
                    
                    // Display Tags
                    if (newCustomName !== "" || (newLore && newLore.length > 0)) {
                        if (!existingItem.tag.display) existingItem.tag.display = {};
                        if (newCustomName !== "") existingItem.tag.display.Name = makeString(newCustomName);
                        else if (existingItem.tag.display.Name) delete existingItem.tag.display.Name;
                        
                        if (newLore && newLore.length > 0) existingItem.tag.display.Lore = newLore.map(l => makeString(l));
                        else if (existingItem.tag.display.Lore) delete existingItem.tag.display.Lore;
                    } else if (existingItem.tag.display) {
                        delete existingItem.tag.display.Name;
                        delete existingItem.tag.display.Lore;
                    }
                    
                    // Enchantment Tags
                    if (newEnchants && newEnchants.length > 0) {
                        existingItem.tag.ench = newEnchants.map(e => ({
                            id: makeShort(e.id),
                            lvl: makeShort(e.lvl)
                        }));
                    } else if (existingItem.tag.ench) {
                        delete existingItem.tag.ench;
                    }
                    
                } else {
                    // Cleanup if user erased the fields entirely
                    if (existingItem.tag) {
                        if (existingItem.tag.display) {
                            delete existingItem.tag.display.Name;
                            delete existingItem.tag.display.Lore;
                        }
                        if (existingItem.tag.ench) delete existingItem.tag.ench;
                    }
                }
                
                // Rules Module (Unbreakable, Keep On Death, Item Lock)
                if (ruleUnbreakable) {
                    if (!existingItem.tag) existingItem.tag = {};
                    existingItem.tag.Unbreakable = makeByte(1);
                } else if (existingItem.tag && existingItem.tag.Unbreakable) {
                    delete existingItem.tag.Unbreakable;
                }
                
                if (ruleKeepOnDeath) {
                    if (!existingItem.tag) existingItem.tag = {};
                    existingItem.tag['minecraft:keep_on_death'] = {};
                } else if (existingItem.tag && existingItem.tag['minecraft:keep_on_death']) {
                    delete existingItem.tag['minecraft:keep_on_death'];
                }
                
                if (ruleItemLock !== 'none') {
                    if (!existingItem.tag) existingItem.tag = {};
                    existingItem.tag['minecraft:item_lock'] = {
                        mode: makeString(ruleItemLock)
                    };
                } else if (existingItem.tag && existingItem.tag['minecraft:item_lock']) {
                    delete existingItem.tag['minecraft:item_lock'];
                }
                
                // Armor/Gear Module (Trims & Custom Color)
                if (trimPattern !== undefined && trimMaterial !== undefined) {
                    if (trimPattern || trimMaterial) {
                        if (!existingItem.tag) existingItem.tag = {};
                        if (!existingItem.tag.Trim) existingItem.tag.Trim = {};
                        
                        const finalPat = trimPattern.includes(':') ? trimPattern : `minecraft:${trimPattern}`;
                        const finalMat = trimMaterial.includes(':') ? trimMaterial : `minecraft:${trimMaterial}`;
                        
                        if (trimPattern) existingItem.tag.Trim.Pattern = makeString(finalPat);
                        else delete existingItem.tag.Trim.Pattern;
                        
                        if (trimMaterial) existingItem.tag.Trim.Material = makeString(finalMat);
                        else delete existingItem.tag.Trim.Material;
                    } else if (existingItem.tag && existingItem.tag.Trim) {
                        delete existingItem.tag.Trim;
                    }
                }
                
                
                if (customColorInt !== null) {
                    if (!existingItem.tag) existingItem.tag = {};
                    existingItem.tag.customColor = makeInt(customColorInt);
                } else if (existingItem.tag && existingItem.tag.customColor !== undefined) {
                    delete existingItem.tag.customColor;
                }
                
                // Blocks Module (CanPlaceOn / CanDestroy)
                if (newCanPlaceOn && newCanPlaceOn.length > 0) {
                    if (!existingItem.tag) existingItem.tag = {};
                    existingItem.tag.CanPlaceOn = newCanPlaceOn.map(b => makeString(b));
                } else if (existingItem.tag && existingItem.tag.CanPlaceOn) {
                    delete existingItem.tag.CanPlaceOn;
                }
                
                if (newCanDestroy && newCanDestroy.length > 0) {
                    if (!existingItem.tag) existingItem.tag = {};
                    existingItem.tag.CanDestroy = newCanDestroy.map(b => makeString(b));
                } else if (existingItem.tag && existingItem.tag.CanDestroy) {
                    delete existingItem.tag.CanDestroy;
                }
                
                // Signs Module (BlockEntityTag Front/Back Text)
                if (signFrontText !== "" || signBackText !== "") {
                    if (!existingItem.tag) existingItem.tag = {};
                    if (!existingItem.tag.BlockEntityTag) existingItem.tag.BlockEntityTag = {};
                    
                    if (signFrontText !== "") {
                        if (!existingItem.tag.BlockEntityTag.FrontText) existingItem.tag.BlockEntityTag.FrontText = {};
                        existingItem.tag.BlockEntityTag.FrontText.Text = makeString(signFrontText);
                    } else if (existingItem.tag.BlockEntityTag.FrontText) {
                        delete existingItem.tag.BlockEntityTag.FrontText;
                    }
                    
                    if (signBackText !== "") {
                        if (!existingItem.tag.BlockEntityTag.BackText) existingItem.tag.BlockEntityTag.BackText = {};
                        existingItem.tag.BlockEntityTag.BackText.Text = makeString(signBackText);
                    } else if (existingItem.tag.BlockEntityTag.BackText) {
                        delete existingItem.tag.BlockEntityTag.BackText;
                    }
                } else if (existingItem.tag && existingItem.tag.BlockEntityTag) {
                    if (existingItem.tag.BlockEntityTag.FrontText) delete existingItem.tag.BlockEntityTag.FrontText;
                    if (existingItem.tag.BlockEntityTag.BackText) delete existingItem.tag.BlockEntityTag.BackText;
                }
                // Books Module (title, author, pages)
                if (bookTitle !== "") {
                    if (!existingItem.tag) existingItem.tag = {};
                    existingItem.tag.title = makeString(bookTitle);
                } else if (existingItem.tag && existingItem.tag.title) {
                    delete existingItem.tag.title;
                }
                
                if (bookAuthor !== "") {
                    if (!existingItem.tag) existingItem.tag = {};
                    existingItem.tag.author = makeString(bookAuthor);
                } else if (existingItem.tag && existingItem.tag.author) {
                    delete existingItem.tag.author;
                }
                
                if (bookPages && bookPages.length > 0) {
                    if (!existingItem.tag) existingItem.tag = {};
                    existingItem.tag.pages = bookPages.map(p => makeString(p));
                } else if (existingItem.tag && existingItem.tag.pages) {
                    delete existingItem.tag.pages;
                }
                
                // Potions Module (custom_potion_effects)
                if (customPotionEffects && customPotionEffects.length > 0) {
                    if (!existingItem.tag) existingItem.tag = {};
                    existingItem.tag.custom_potion_effects = customPotionEffects.map(eff => {
                        return {
                            Id: makeByte(eff.Id),
                            Amplifier: makeByte(eff.Amplifier),
                            Duration: makeInt(eff.Duration),
                            ShowParticles: makeByte(eff.ShowParticles)
                        };
                    });
                } else if (existingItem.tag && existingItem.tag.custom_potion_effects) {
                    delete existingItem.tag.custom_potion_effects;
                }
                
                // Stew Module (effects)
                if (stewEffectsPayload !== undefined) {
                    if (stewEffectsPayload && stewEffectsPayload.length > 0) {
                        if (!existingItem.tag) existingItem.tag = {};
                        existingItem.tag.effects = stewEffectsPayload.map(eff => ({
                            effect: makeByte(eff.effect),
                            effect_duration: makeInt(eff.duration)
                        }));
                    } else if (existingItem.tag && existingItem.tag.effects) {
                        delete existingItem.tag.effects;
                    }
                }
                
                // Spawner Module (BlockEntityTag)
                if (spawnerPayload !== undefined) {
                    if (spawnerPayload.hasData) {
                        if (!existingItem.tag) existingItem.tag = {};
                        if (!existingItem.tag.BlockEntityTag) existingItem.tag.BlockEntityTag = {};
                        
                        existingItem.tag.BlockEntityTag.EntityIdentifier = makeString(spawnerPayload.entityId);
                        
                        if (!isNaN(spawnerPayload.spawnCount)) existingItem.tag.BlockEntityTag.SpawnCount = makeShort(spawnerPayload.spawnCount);
                        else delete existingItem.tag.BlockEntityTag.SpawnCount;
                        
                        if (!isNaN(spawnerPayload.spawnRange)) existingItem.tag.BlockEntityTag.SpawnRange = makeShort(spawnerPayload.spawnRange);
                        else delete existingItem.tag.BlockEntityTag.SpawnRange;
                        
                        if (!isNaN(spawnerPayload.minDelay)) existingItem.tag.BlockEntityTag.MinSpawnDelay = makeShort(spawnerPayload.minDelay);
                        else delete existingItem.tag.BlockEntityTag.MinSpawnDelay;
                        
                        if (!isNaN(spawnerPayload.maxDelay)) existingItem.tag.BlockEntityTag.MaxSpawnDelay = makeShort(spawnerPayload.maxDelay);
                        else delete existingItem.tag.BlockEntityTag.MaxSpawnDelay;
                        
                        if (!isNaN(spawnerPayload.maxNearby)) existingItem.tag.BlockEntityTag.MaxNearbyEntities = makeShort(spawnerPayload.maxNearby);
                        else delete existingItem.tag.BlockEntityTag.MaxNearbyEntities;
                        
                        if (!isNaN(spawnerPayload.playerRange)) existingItem.tag.BlockEntityTag.RequiredPlayerRange = makeShort(spawnerPayload.playerRange);
                        else delete existingItem.tag.BlockEntityTag.RequiredPlayerRange;
                        
                    } else if (existingItem.tag && existingItem.tag.BlockEntityTag) {
                        delete existingItem.tag.BlockEntityTag.EntityIdentifier;
                        delete existingItem.tag.BlockEntityTag.SpawnCount;
                        delete existingItem.tag.BlockEntityTag.SpawnRange;
                        delete existingItem.tag.BlockEntityTag.MinSpawnDelay;
                        delete existingItem.tag.BlockEntityTag.MaxSpawnDelay;
                        delete existingItem.tag.BlockEntityTag.MaxNearbyEntities;
                        delete existingItem.tag.BlockEntityTag.RequiredPlayerRange;
                    }
                    
                    if (existingItem.tag && existingItem.tag.BlockEntityTag && Object.keys(existingItem.tag.BlockEntityTag).length === 0) {
                        delete existingItem.tag.BlockEntityTag;
                    }
                }
                
                // Loot Table Module (BlockEntityTag)
                if (lootPayload !== undefined) {
                    if (lootPayload && (lootPayload.table !== '' || lootPayload.seed !== '')) {
                        if (!existingItem.tag) existingItem.tag = {};
                        if (!existingItem.tag.BlockEntityTag) existingItem.tag.BlockEntityTag = {};
                        
                        if (lootPayload.table !== '') {
                            existingItem.tag.BlockEntityTag.LootTable = makeString(lootPayload.table);
                        } else {
                            delete existingItem.tag.BlockEntityTag.LootTable;
                        }
                        
                        if (lootPayload.seed !== '' && !isNaN(parseInt(lootPayload.seed))) {
                            // Bedrock strictly expects the LootTableSeed as a TAG_Int
                            existingItem.tag.BlockEntityTag.LootTableSeed = makeInt(parseInt(lootPayload.seed));
                        } else if (existingItem.tag.BlockEntityTag.LootTableSeed !== undefined) {
                            delete existingItem.tag.BlockEntityTag.LootTableSeed;
                        }
                    } else if (existingItem.tag && existingItem.tag.BlockEntityTag) {
                        delete existingItem.tag.BlockEntityTag.LootTable;
                        delete existingItem.tag.BlockEntityTag.LootTableSeed;
                        if (Object.keys(existingItem.tag.BlockEntityTag).length === 0) delete existingItem.tag.BlockEntityTag;
                    }
                }
                
                // Maps Module
                if (mapPayload !== undefined) {
                    if (mapPayload.hasData) {
                        if (!existingItem.tag) existingItem.tag = {};
                        
                        // Bedrock expects map_uuid as a TAG_Long. We force BigInt casting.
                        try {
                            existingItem.tag.map_uuid = BigInt(mapPayload.uuid);
                        } catch (e) {
                            existingItem.tag.map_uuid = BigInt(0);
                        }
                        
                        if (mapPayload.index !== '') existingItem.tag.map_name_index = makeInt(parseInt(mapPayload.index));
                        else if (existingItem.tag.map_name_index !== undefined) delete existingItem.tag.map_name_index;
                        
                        if (mapPayload.scaling) existingItem.tag.map_is_scaling = makeByte(1);
                        else if (existingItem.tag.map_is_scaling !== undefined) delete existingItem.tag.map_is_scaling;
                        
                        if (mapPayload.target) existingItem.tag.map_display_custom_name = makeString(mapPayload.target);
                        else if (existingItem.tag.map_display_custom_name !== undefined) delete existingItem.tag.map_display_custom_name;
                        
                    } else if (existingItem.tag) {
                        delete existingItem.tag.map_uuid;
                        delete existingItem.tag.map_name_index;
                        delete existingItem.tag.map_is_scaling;
                        delete existingItem.tag.map_display_custom_name;
                    }
                }
                
                
                // Banners & Shields Module (Base & Patterns)
                if (shieldBaseColor !== undefined) {
                    if (shieldBaseColor !== null) {
                        if (!existingItem.tag) existingItem.tag = {};
                        existingItem.tag.Base = makeInt(shieldBaseColor);
                    } else if (existingItem.tag && existingItem.tag.Base !== undefined) {
                        delete existingItem.tag.Base;
                    }
                }
                
                if (bannerPatterns !== undefined) {
                    if (!existingItem.tag) existingItem.tag = {};
                    if (bannerPatterns.length > 0) {
                        // Bedrock strictly expects the pattern string code and an Int for color
                        existingItem.tag.Patterns = bannerPatterns.map(p => ({
                            Pattern: makeString(p.Pattern),
                            Color: makeInt(p.Color)
                        }));
                    } else if (existingItem.tag.Patterns) {
                        delete existingItem.tag.Patterns;
                    }
                }
                
                
                // Fireworks Module
                if (fireworksPayload !== undefined) {
                    if (!existingItem.tag) existingItem.tag = {};
                    if (fireworksPayload) {
                        existingItem.tag.Fireworks = {
                            Flight: makeByte(fireworksPayload.Flight),
                            Explosions: fireworksPayload.Explosions.map(ex => ({
                                FireworkType: makeByte(ex.FireworkType),
                                FireworkFlicker: makeByte(ex.FireworkFlicker),
                                FireworkTrail: makeByte(ex.FireworkTrail),
                                // Bedrock specifically expects TAG_Byte_Array for firework colors!
                                FireworkColor: new Int8Array(ex.FireworkColor),
                                FireworkFade: new Int8Array(ex.FireworkFade)
                            }))
                        };
                    } else if (existingItem.tag.Fireworks) {
                        delete existingItem.tag.Fireworks;
                    }
                }
                
                // Instrument Module
                if (instrumentTag !== undefined) {
                    if (instrumentTag !== "") {
                        if (!existingItem.tag) existingItem.tag = {};
                        existingItem.tag.instrument = makeString(instrumentTag);
                    } else if (existingItem.tag && existingItem.tag.instrument) {
                        delete existingItem.tag.instrument;
                    }
                }
                
                // Entity Variant Module
                if (entityVariant !== undefined) {
                    if (entityVariant !== null) {
                        if (!existingItem.tag) existingItem.tag = {};
                        existingItem.tag.Variant = makeInt(entityVariant);
                    } else if (existingItem.tag && existingItem.tag.Variant !== undefined) {
                        delete existingItem.tag.Variant;
                    }
                }
                
                // Apply Nested Container Items
                if (nestedItemsPayload) {
                    if (!existingItem.tag) existingItem.tag = {};
                    const isBundle = newId.includes('bundle');
                    
                    existingItem.tag.Items = nestedItemsPayload.map(n => {
                        const parsedNested = {
                            Name: makeString(n.Name),
                            Count: makeByte(n.Count.valueOf ? n.Count.valueOf() : n.Count),
                            Damage: makeShort(n.Damage !== undefined ? (n.Damage.valueOf ? n.Damage.valueOf() : n.Damage) : 0)
                        };
                        
                        // Shulkers require strict Slot bytes. Bundles are LIFO stacks and will corrupt if given Slot coordinates!
                        if (!isBundle) {
                            parsedNested.Slot = makeByte(n.Slot.valueOf ? n.Slot.valueOf() : n.Slot);
                        }
                        
                        // Pass through our specific inline injected tags!
                        if (n.tag) {
                            parsedNested.tag = {};
                            if (n.tag.display && n.tag.display.Name) {
                                parsedNested.tag.display = { Name: makeString(n.tag.display.Name) };
                            }
                            if (n.tag.ench && n.tag.ench.length > 0) {
                                parsedNested.tag.ench = n.tag.ench.map(e => ({
                                    id: makeShort(e.id !== undefined ? (e.id.valueOf ? e.id.valueOf() : e.id) : 0),
                                    lvl: makeShort(e.lvl !== undefined ? (e.lvl.valueOf ? e.lvl.valueOf() : e.lvl) : 1)
                                }));
                            }
                        }
                        return parsedNested;
                    });
                }
                
                
                
                
                
                
                if (containerType === 'Inventory' && !existingItem.Slot) {
                    
                    existingItem.Slot = makeByte(slot);
                    targetList.push(existingItem);
                }
                
                safeSend('STATUS', `Worker patched [${containerType}] slot ${slot} to ${newId} x${newCount}`, 'debug');
            }
        } catch (err) {
            safeSend('STATUS', `Update Item Error: ${err.message}`, 'error');
        }
    }
     else if (type === 'GENERATE_MAP_ART') {
        try {
            const { uuid, pixels } = payload;
            
            const makeByte = (val) => self.NBT.Byte ? new self.NBT.Byte(val) : (self.NBT.Int8 ? new self.NBT.Int8(val) : val);
            const makeShort = (val) => self.NBT.Short ? new self.NBT.Short(val) : (self.NBT.Int16 ? new self.NBT.Int16(val) : val);
            const makeInt = (val) => self.NBT.Int ? new self.NBT.Int(val) : (self.NBT.Int32 ? new self.NBT.Int32(val) : val);
            
            // True-Color 64k Byte Array
            const mapColors64k = new Int8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);

            const purePayload = {
                colors: mapColors64k,
                // CRITICAL FIX 1: Omit 'decorations' entirely to prevent empty TAG_List (TAG_End) C++ parser crashes
                dimension: makeByte(0),
                fullyExplored: makeByte(1),
                height: makeShort(128),
                mapId: BigInt(uuid),
                mapLocked: makeByte(1),
                parentMapId: BigInt(-1), // CRITICAL FIX 2: -1 breaks the infinite parent-rendering recursion!
                scale: makeByte(0),
                unlimitedTracking: makeByte(0),
                width: makeShort(128),
                xCenter: makeInt(0),
                zCenter: makeInt(0)
            };

            // Park it safely in the ledger wrapped inside a data object for the exporter
            self.patchLedger.set('map_' + uuid, { _is_map: true, data: purePayload });

            safeSend('STATUS', `Map Art generated flawlessly for UUID ${uuid}!`, 'success');

        } catch (err) {
            safeSend('STATUS', 'Error generating map art: ' + err.message, 'error');
        }
    }

else if (type === 'LOAD_MAP_ART') {
        try {
            const { uuid } = payload;
            const targetKey = 'map_' + uuid;
            let mapNBT = null;
            let nbtStart = 0; // FIX: Declared at the top so it survives until the safeSend payload!

            if (self.patchLedger.has(targetKey)) {
                mapNBT = self.patchLedger.get(targetKey);
            } else {
                // Sweep LevelDB for the map key
                const readOptions = self.Module._leveldb_readoptions_create();
                const iterator = self.Module._leveldb_create_iterator(self.dbPtr, readOptions);
                self.Module._leveldb_iter_seek_to_first(iterator);

                const lenPtr = self.Module._malloc(4);
                let foundRaw = null;

                while (self.Module._leveldb_iter_valid(iterator)) {
                    const keyPtr = self.Module._leveldb_iter_key(iterator, lenPtr);
                    const keyLen = self.Module.getValue(lenPtr, 'i32');
                    const keyBytes = new Uint8Array(HEAPU8.buffer, keyPtr, keyLen);
                    const keyStr = new TextDecoder().decode(keyBytes);

                    if (keyStr === targetKey) {
                        const valPtr = self.Module._leveldb_iter_value(iterator, lenPtr);
                        const valLen = self.Module.getValue(lenPtr, 'i32');
                        foundRaw = new Uint8Array(HEAPU8.subarray(valPtr, valPtr + valLen));
                        break;
                    }
                    self.Module._leveldb_iter_next(iterator);
                }
                self.Module._leveldb_iter_destroy(iterator);
                self.Module._leveldb_readoptions_destroy(readOptions);
                self.Module._free(lenPtr);

                                if (foundRaw) {
                    // BRUTE-FORCE BYPASS: Try parsing every 0x0A until the parser confirms a valid NBT structure
                    for (let i = 0; i < foundRaw.length - 2; i++) {
                        if (foundRaw[i] === 0x0A) {
                            try {
                                mapNBT = await self.NBT.read(foundRaw.slice(i), { endian: 'little' });
                                nbtStart = i; // If it parsed without crashing, this is the true start!
                                break;
                            } catch (e) {
                                // False positive byte in the header. Ignore and keep sweeping!
                            }
                        }
                    }
                }
            }


            // DEEP SEARCH: Locate the 65,536 byte array (True-Color RGBA) regardless of wrapper
            let colors = null;
            const searchForColors = (obj) => {
                if (!obj || colors) return;
                // HTML Canvas and Bedrock true-color maps both use exactly 65,536 bytes
                if ((ArrayBuffer.isView(obj) || Array.isArray(obj)) && obj.byteLength === 65536) {
                    colors = obj; return;
                }
                if (typeof obj === 'object') {
                    for (const key in obj) {
                        if (colors) break;
                        let val = obj[key];
                        if (val && typeof val.valueOf === 'function') val = val.valueOf();
                        
                        if (val && val.byteLength === 65536) {
                            colors = val; break;
                        }
                        if (typeof val === 'object') searchForColors(val);
                    }
                }
            };
            searchForColors(mapNBT);

            if (!colors) {
                safeSend('STATUS', `Map ${uuid} contains no valid True-Color pixel data!`, 'warn');
                colors = new Uint8Array(65536);
            }

            // Create a safe 8-bit unsigned view of the memory buffer
            const colorBuffer = new Uint8Array(colors.buffer || colors, colors.byteOffset || 0, 65536);
            
            // Build the RGBA array for the HTML Canvas
            const rgba = new Uint8ClampedArray(128 * 128 * 4);
            
            // 1:1 Pixel Mapping! Bedrock bytes dump flawlessly into the UI Canvas
            rgba.set(colorBuffer);

            // Stringify the NBT in the background thread to prevent UI DOM crashes
            const safeNbtStr = JSON.stringify(mapNBT, (key, value) => {
                if (typeof value === 'bigint') return value.toString() + 'n';
                if (value && value.byteLength === 65536) return `[Map Colors Array: 65536 bytes]`;
                if (ArrayBuffer.isView(value)) return `[Binary Buffer: ${value.byteLength} bytes]`;
                if (Array.isArray(value) && value.length > 100) return `[Massive Array: ${value.length} items]`;
                if (value && typeof value.valueOf === 'function' && typeof value.valueOf() !== 'object') return value.valueOf();
                return value;
            }, 2);

            safeSend('MAP_ART_LOADED', { uuid, rgba, nbtStr: safeNbtStr, headerLen: nbtStart }, 'success');

        } catch (err) {
            safeSend('STATUS', 'Error loading map art: ' + err.message, 'error');
        }
    }


    
    else if (type === 'EXPORT_WORLD') {
        safeSend('STATUS', 'Starting hybrid export process...', 'warn');
        
        try {
            const players = self.patchLedger.get('players');
            if (players) {
                safeSend('STATUS', 'Compiling NBT edits to binary...', 'info');
                const writeOptions = self.Module._leveldb_writeoptions_create();
                const errPtr = self.Module._malloc(4);
                
                for (const player of players) {
                    // 1. Serialize the modified NBT back to binary (Bedrock requires little-endian)
                    const nbtBinary = await self.NBT.write(player.data, { endian: 'little' });
                    
                    // 2. Re-attach the Bedrock-specific header we saved during the sweep
                    const finalPayload = new Uint8Array(player.header.length + nbtBinary.length);
                    finalPayload.set(player.header, 0);
                    finalPayload.set(nbtBinary, player.header.length);
                    
                    // 3. Write securely back to the C++ LevelDB engine
                    const keyBytes = new TextEncoder().encode(player.id);
                    const keyPtr = self.Module._malloc(keyBytes.length);
                    HEAPU8.set(keyBytes, keyPtr);
                    
                    const valPtr = self.Module._malloc(finalPayload.length);
                    HEAPU8.set(finalPayload, valPtr);
                    
                                        self.Module.setValue(errPtr, 0, 'i32');
                    self.Module._leveldb_put(self.dbPtr, writeOptions, keyPtr, keyBytes.length, valPtr, finalPayload.length, errPtr);
                    
                    self.Module._free(keyPtr);
                    self.Module._free(valPtr);
                }

                // -> NEW MAP ART EXPORTER <-
                // -> TRUE-COLOR MAP ART EXPORTER <-
                for (const [key, value] of self.patchLedger.entries()) {
                    if (key.startsWith('map_')) {
                        // Force strict little-endian NBT with an empty root name ("") to perfectly match Vanilla structure
                        const mapBinary = await self.NBT.write(value.data, { endian: 'little', name: '' });
                        
                        const keyBytes = new TextEncoder().encode(key);
                        const keyPtr = self.Module._malloc(keyBytes.length);
                        HEAPU8.set(keyBytes, keyPtr);
                        
                        const valPtr = self.Module._malloc(mapBinary.length);
                        HEAPU8.set(mapBinary, valPtr);
                        
                        self.Module.setValue(errPtr, 0, 'i32');
                        // Write pure binary with NO chunk headers to prevent C++ DB crashes
                        self.Module._leveldb_put(self.dbPtr, writeOptions, keyPtr, keyBytes.length, valPtr, mapBinary.length, errPtr);
                        
                        self.Module._free(keyPtr);
                        self.Module._free(valPtr);
                    }
                }


                
                self.Module._leveldb_writeoptions_destroy(writeOptions);
                self.Module._free(errPtr);
                safeSend('STATUS', 'All edits and maps committed to LevelDB.', 'success');
            }

            
            // --- 4. Close DB to flush data to Emscripten's Virtual FS ---
            self.Module._leveldb_close(self.dbPtr);
            self.dbPtr = 0; // Prevent further operations
            safeSend('STATUS', 'Database connection closed and flushed.', 'info');
            
            // --- 5. Re-zip the world ---
            safeSend('STATUS', 'Re-packaging .mcworld file...', 'warn');
            
            self.originalWorldBlob.arrayBuffer().then(buffer => {
                const originalZip = fflate.unzipSync(new Uint8Array(buffer));
                
                // Determine the db path inside the original zip
                let dbPath = 'db';
                for (const filename of Object.keys(originalZip)) {
                    if (filename.endsWith('CURRENT')) {
                        dbPath = filename.substring(0, filename.lastIndexOf('/'));
                        break;
                    }
                }
                
                // Erase the old DB files from the zip object
                for (const filename of Object.keys(originalZip)) {
                    if (filename.startsWith(dbPath + '/')) {
                        delete originalZip[filename];
                    }
                }
                
                // Walk the Virtual FS and inject the newly compiled DB files
                function collectFSFiles(dir) {
                    // FIX: Drop self.Module prefix. FS is accessed directly from the global scope!
                    const items = FS.readdir(dir);
                    for (const item of items) {
                        if (item === '.' || item === '..') continue;
                        const fullPath = dir + '/' + item;
                        const stat = FS.stat(fullPath);
                        if (FS.isDir(stat.mode)) {
                            collectFSFiles(fullPath);
                        } else {
                            const zipPath = fullPath.startsWith('/') ? fullPath.substring(1) : fullPath;
                            originalZip[zipPath] = FS.readFile(fullPath);
                        }
                    }
                }
                
                collectFSFiles(dbPath);
                
                // Compress the final playable world
                const finalZipBytes = fflate.zipSync(originalZip);
                const finalBlob = new Blob([finalZipBytes], { type: 'application/octet-stream' });
                
                // Fire the package over the firewall to trigger the UI download
                postMessage({ type: 'WORLD_EXPORT_READY', payload: finalBlob });
                safeSend('STATUS', 'Export package built successfully!', 'success');
            }).catch(err => {
                // FIX: Catch async errors so they don't fail silently
                safeSend('STATUS', `Repackaging failed: ${err.message}`, 'error');
            });
            
        } catch (e) {
            safeSend('STATUS', `Export failed: ${e.message}`, 'error');
        }
    }
    else if (type === 'MOUNT_WORLD_BLOB') {
        self.originalWorldBlob = payload;
        safeSend('STATUS', 'Mounting hybrid blob to virtual memory...', 'info');
        
        payload.arrayBuffer().then(async buffer => {
            safeSend('STATUS', 'Unzipping database files...', 'info');
            try {
                const zip = fflate.unzipSync(new Uint8Array(buffer));
                let dbFileCount = 0;
                
                // Extract ONLY the LevelDB files to the virtual filesystem
                for (const [filename, data] of Object.entries(zip)) {
                    if (filename.includes('db/') && data.length > 0) {
                        const parts = filename.split('/');
                        let currentPath = '';
                        for (let i = 0; i < parts.length - 1; i++) {
                            currentPath += (i === 0 ? '' : '/') + parts[i];
                            // FIX: Access the Emscripten FS directly from the global scope
                            try { FS.mkdir(currentPath); } catch (e) {}
                        }
                        FS.writeFile(filename, data);
                        dbFileCount++;
                    }
                }
                
                safeSend('STATUS', `Parked ${dbFileCount} DB files in virtual memory.`, 'success');
                
                // 1. Locate the exact database directory path inside the zip
                let dbPath = 'db';
                for (const filename of Object.keys(zip)) {
                    if (filename.endsWith('CURRENT')) {
                        dbPath = filename.substring(0, filename.lastIndexOf('/'));
                        break;
                    }
                }
                
                // 2. Allocate C++ Options & Error Pointers
                const options = self.Module._leveldb_options_create();
                const errPtr = self.Module._malloc(4);
                self.Module.setValue(errPtr, 0, 'i32');
                
                // 3. Convert path to null-terminated UTF-8 byte array for C++
                const encoder = new TextEncoder();
                const pathBytes = encoder.encode(dbPath + '\0');
                const pathPtr = self.Module._malloc(pathBytes.length);
                HEAPU8.set(pathBytes, pathPtr);
                
                // 4. Mount the database via C++
                self.dbPtr = self.Module._leveldb_open(options, pathPtr, errPtr);
                
                // 5. Read potential errors securely from WASM memory
                const errVal = self.Module.getValue(errPtr, 'i32');
                if (errVal !== 0) {
                    let errMsg = '';
                    for (let i = errVal; HEAPU8[i] !== 0; i++) {
                        errMsg += String.fromCharCode(HEAPU8[i]);
                    }
                    safeSend('STATUS', `LevelDB C++ Error: ${errMsg}`, 'error');
                    if (self.Module._leveldb_free) self.Module._leveldb_free(errVal);
                } else if (self.dbPtr === 0) {
                    safeSend('STATUS', 'LevelDB failed to mount (Null Pointer).', 'error');
                } else {
                    safeSend('STATUS', `LevelDB connected at '/${dbPath}'! Ready for patch tracking.`, 'success');
                    
                    // Trigger the NBT extraction sequence
                    await performDatabaseSweep();
                }
                
                // Cleanup allocated memory to prevent RAM leaks
                
                self.Module._leveldb_options_destroy(options);
                self.Module._free(pathPtr);
                self.Module._free(errPtr);
                
            }
            catch (err) {
                safeSend('STATUS', `Hybrid mount failed: ${err.message}`, 'error');
            }
        }).catch(err => {
            safeSend('STATUS', `Failed to read file buffer: ${err.message}`, 'error');
        });
    }
};

// --- 5. DATABASE SWEEP & NBT PARSER ---
async function performDatabaseSweep() {
    safeSend('STATUS', 'Sweeping database for players...', 'info');
    
    const readOptions = self.Module._leveldb_readoptions_create();
    const iterator = self.Module._leveldb_create_iterator(self.dbPtr, readOptions);
    self.Module._leveldb_iter_seek_to_first(iterator);
    
    const lenPtr = self.Module._malloc(4);
    const foundPlayers = [];
    
    // Iterate through LevelDB keys
    while (self.Module._leveldb_iter_valid(iterator) !== 0) {
        const kPtr = self.Module._leveldb_iter_key(iterator, lenPtr);
        const kLen = self.Module.getValue(lenPtr, 'i32');
        const keyBytes = new Uint8Array(HEAPU8.subarray(kPtr, kPtr + kLen));
        
        const keyStr = self.Module.UTF8ToString(kPtr, kLen);
        
        // Target player data
        if (keyStr.startsWith('player_') || keyStr === '~local_player') {
            const vPtr = self.Module._leveldb_iter_value(iterator, lenPtr);
            const vLen = self.Module.getValue(lenPtr, 'i32');
            const rawNBTData = new Uint8Array(HEAPU8.subarray(vPtr, vPtr + vLen));
            
            // Bedrock player NBT starts after a variable length string. Locate the true NBT Root (0x0A)
            let nbtStartIndex = 0;
            for (let i = 0; i < rawNBTData.length; i++) {
                if (rawNBTData[i] === 0x0A) { nbtStartIndex = i; break; }
            }
            
            foundPlayers.push({
                id: keyStr,
                header: rawNBTData.slice(0, nbtStartIndex), // Keep the Bedrock-specific header safe
                buffer: rawNBTData.slice(nbtStartIndex) // The pure NBT binary to parse
            });
        }
        
        self.Module._leveldb_iter_next(iterator);
    }
    
    // Clear C++ memory
    self.Module._leveldb_iter_destroy(iterator);
    self.Module._leveldb_readoptions_destroy(readOptions);
    self.Module._free(lenPtr);
    
    if (foundPlayers.length === 0) {
        safeSend('STATUS', 'No player data found in this world!', 'error');
        return;
    }
    
    safeSend('STATUS', `Sweep complete! Found ${foundPlayers.length} player(s). Booting NBT Parser...`, 'info');
    
    // Dynamically load NBTify to preserve RAM
    try {
        const NBT = await import('https://esm.sh/nbtify');
        self.NBT = NBT; // Cache globally for the worker to use later during exports
        
        const parsedPlayers = [];
        for (const player of foundPlayers) {
            const parsedData = await NBT.read(player.buffer);
            parsedPlayers.push({ id: player.id, header: player.header, data: parsedData });
        }
        
        // Park the pristine, heavy Bedrock objects safely in the worker's RAM
        self.patchLedger.set('players', parsedPlayers);
        
        // Fire the sanitized clone over the firewall to the UI
        safeSend('PLAYER_DATA_READY', { players: parsedPlayers }, 'success');
        
    } catch (err) {
        safeSend('STATUS', `NBT Parser crashed: ${err.message}`, 'error');
    }
}