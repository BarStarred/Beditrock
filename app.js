// --- 1. GLOBAL STATE & UI BINDINGS ---
window.worker = new Worker('worker.js');

// Kill the old broken Service Worker
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then(function(registrations) {
        for(let registration of registrations) {
            registration.unregister();
        }
    });
}

// Prepare the new synchronous Object URL cache
window.localAssetCache = new Map();

// --- ORE UI GLOBAL ENGINE ---
const OreUI = {
    init() {
        document.querySelectorAll('select').forEach(sel => OreUI.build(sel));
        
        // Auto-skin any newly created selects (e.g. dynamically generated ones)
        const observer = new MutationObserver(mutations => {
            mutations.forEach(m => {
                if (m.type === 'childList') {
                    if (m.target.tagName === 'SELECT') OreUI.build(m.target);
                    m.addedNodes.forEach(n => {
                        if (n.tagName === 'SELECT') OreUI.build(n);
                        else if (n.querySelectorAll) n.querySelectorAll('select').forEach(sel => OreUI.build(sel));
                    });
                }
            });
        });
        observer.observe(document.body, { childList: true, subtree: true });

        // Intercept programmatic value assignments so the UI stays in sync!
        const originalVal = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
        Object.defineProperty(HTMLSelectElement.prototype, 'value', {
            get: function() { return originalVal.get.call(this); },
            set: function(val) {
                originalVal.set.call(this, val);
                OreUI.sync(this);
            }
        });

        // Close dropdowns on outside click
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.ore-select-wrapper')) {
                document.querySelectorAll('.ore-select-dropdown').forEach(d => d.style.display = 'none');
                document.querySelectorAll('.ore-select-display').forEach(d => d.classList.remove('open'));
            }
        });
    },
    
        build(selectEl) {
        if (selectEl.classList.contains('ore-hidden')) {
            const wrapper = selectEl.nextElementSibling;
            if (wrapper && wrapper.classList.contains('ore-select-wrapper')) wrapper.remove();
        }
        
        // Check if the native element is hidden by our application logic
        const isNativeHidden = selectEl.style.display === 'none';
        
        selectEl.classList.add('ore-hidden');
        
        const wrapper = document.createElement('div');
        wrapper.className = 'ore-select-wrapper';
        if (selectEl.style.flex) wrapper.style.flex = selectEl.style.flex;
        if (selectEl.style.width) wrapper.style.width = selectEl.style.width;
        
        // INHERIT VISIBILITY: If native is hidden, keep OreUI hidden!
        if (isNativeHidden) {
            wrapper.style.display = 'none';
        }

        
        const display = document.createElement('div');
        display.className = 'ore-select-display';
        const selectedOpt = selectEl.options[selectEl.selectedIndex] || selectEl.options[0];
        display.textContent = selectedOpt ? selectedOpt.textContent : '';
        
        const dropdown = document.createElement('div');
        dropdown.className = 'ore-select-dropdown';
        
        Array.from(selectEl.options).forEach((opt, index) => {
            const item = document.createElement('div');
            item.className = 'ore-select-option';
            if (index === selectEl.selectedIndex) item.classList.add('selected');
            item.textContent = opt.textContent;
            
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                selectEl.selectedIndex = index;
                display.textContent = opt.textContent;
                dropdown.style.display = 'none';
                display.classList.remove('open');
                
                dropdown.querySelectorAll('.ore-select-option').forEach(o => o.classList.remove('selected'));
                item.classList.add('selected');
                
                selectEl.dispatchEvent(new Event('change', { bubbles: true }));
            });
            dropdown.appendChild(item);
        });
        
        display.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = dropdown.style.display === 'block';
            document.querySelectorAll('.ore-select-dropdown').forEach(d => d.style.display = 'none');
            document.querySelectorAll('.ore-select-display').forEach(d => d.classList.remove('open'));
            
            if (!isOpen) {
                dropdown.style.display = 'block';
                display.classList.add('open');
            }
        });
        
        wrapper.appendChild(display);
        wrapper.appendChild(dropdown);
        selectEl.parentNode.insertBefore(wrapper, selectEl.nextSibling);
    },

    sync(selectEl) {
        const wrapper = selectEl.nextElementSibling;
        if (wrapper && wrapper.classList.contains('ore-select-wrapper')) {
            const display = wrapper.querySelector('.ore-select-display');
            const selectedOpt = selectEl.options[selectEl.selectedIndex];
            if (selectedOpt) display.textContent = selectedOpt.textContent;
            
            const options = wrapper.querySelectorAll('.ore-select-option');
            options.forEach((opt, idx) => opt.classList.toggle('selected', idx === selectEl.selectedIndex));
        }
    }
};

document.addEventListener('DOMContentLoaded', () => OreUI.init());

const sysLogContainer = document.getElementById('sysLog');
const engineStatus = document.getElementById('engineStatus');
const worldUploadInput = document.getElementById('worldUpload');
const exportPatchBtn = document.getElementById('exportPatchBtn');

// --- 2. TERMINAL ROUTER ---
function printLog(message, level = 'info') {
    const line = document.createElement('div');
    line.className = `log-line ${level}`;
    
    // Prefix formatting based on severity
    const prefix = level === 'success' ? '[ OK ]' :
        level === 'error' ? '[ERR ]' :
        level === 'warn' ? '[WARN]' :
        level === 'debug' ? '[DIAG]' : '[INFO]';
    
    line.textContent = `${prefix} ${message}`;
    sysLogContainer.appendChild(line);
    
    // Auto-scroll to bottom on mobile
    sysLogContainer.scrollTop = sysLogContainer.scrollHeight;
}

// --- 3. WORKER COMMUNICATION FIREWALL ---
window.worker.onmessage = function(e) {
    const { type, payload, level } = e.data;
    
    if (type === 'STATUS') {
        printLog(payload, level);
    }
         else if (type === 'MAP_ART_LOADED') {
            const { uuid, rgba, nbtStr, headerLen } = payload;
            const canvas = document.getElementById('mapArtCanvas');
            const ctx = canvas.getContext('2d');
            
            // Draw the extracted Bedrock pixels onto our hidden canvas
            const imgData = new ImageData(rgba, 128, 128);
            ctx.putImageData(imgData, 0, 0);
            
            const overlay = document.getElementById('mapArtOverlay');
            if (overlay) overlay.style.display = 'none';

            // Extract the painted canvas and display it in our new Interactive Viewport
            const activeImg = document.getElementById('mapActiveImage');
            if (activeImg) {
                activeImg.src = canvas.toDataURL('image/png');
                activeImg.style.width = '100%';
                activeImg.style.height = '100%';
                activeImg.style.imageRendering = 'pixelated';
                activeImg.style.display = 'block';
                
                // Initialize the transform state variables defined below
                if (window.resetMapTransform) window.resetMapTransform();
                else activeImg.style.transform = 'translate(0px, 0px) scale(1)';
            }


            // Hide the loading hint
            const hint = document.getElementById('mapViewportHint');
            if (hint) hint.style.display = 'none';

            // DUMP PRE-PROCESSED NBT TO THE RAW VIEWER (Silent, no alerts)
            const rawNbtView = document.getElementById('editItemRawNbt');
            if (rawNbtView) {
                rawNbtView.value = `// --- LEVELDB MAP NBT PAYLOAD ---\n// Vanilla Header Length: ${headerLen} bytes\n// -------------------------------\n\n` + nbtStr;
            }
        }


    else if (type === 'CACHE_BLOB_READY') {
        // Catch the raw image file from the worker and create a local RAM link!
        const localUrl = URL.createObjectURL(payload.blob);
        window.localAssetCache.set(payload.url, localUrl);
        console.log(`[Main] CACHED: ${payload.url.split('/').pop()} -> ${localUrl} | Total Map Size: ${window.localAssetCache.size}`);
    }

    else if (type === 'PRECACHE_PROGRESS') {
        // Handled dynamically by the Boot Sequence event listener
        window.dispatchEvent(new CustomEvent('cache-telemetry', { detail: payload }));
    }
    else if (type === 'ENGINE_READY') {
        
        engineStatus.textContent = "Engine Online";
        engineStatus.className = "status-badge ready";
    }
    else if (type === 'PLAYER_DATA_READY') {
        printLog(`Sanitized payload received: ${payload.players.length} player(s) loaded safely.`, 'success');
        window.dispatchEvent(new CustomEvent('world-parsed'));
        
        
        // 1. Cache the sanitized data globally
        window.cachedPlayers = payload.players;
        
        // 2. Reveal the workspace
        document.getElementById('inventoryWorkspace').style.display = 'flex';
        
        // 3. Populate the dropdown
        const selector = document.getElementById('playerSelector');
        selector.innerHTML = '';
        window.cachedPlayers.forEach((p, index) => {
            const opt = document.createElement('option');
            opt.value = index;
            opt.textContent = p.id === '~local_player' ? 'Local Player' : p.id;
            selector.appendChild(opt);
        });
        
        // 4. Render the grid
        renderSelectedPlayer();
        
        // 5. Enable the export engine
        document.getElementById('exportPatchBtn').disabled = false;
    }
    else if (type === 'WORLD_EXPORT_READY') {
        const url = URL.createObjectURL(payload);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'Patched_World.zip';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        
        // Revoke the URL to free up mobile memory
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        printLog('Download triggered! The patched world is ready to play.', 'success');
    }
};

// Ping the worker to verify the UI boundary is intact
window.worker.postMessage({ type: 'PING' });

// --- 4. FILE MOUNTING (HYBRID PARKING) ---
worldUploadInput.addEventListener('change', function(e) {
    const file = e.target.files[0];
    if (!file) return;
    
    printLog(`Target acquired: ${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)`, 'info');
    printLog('Dispatching binary blob to Web Worker...', 'debug');
    
    // Pass the raw File object to the worker
    window.worker.postMessage({ type: 'MOUNT_WORLD_BLOB', payload: file });
});

// --- 4. ASSET PIPELINE & MODEL FACTORY ---
const TRIM_COLORS = {
    'amethyst': '#9a5cc6',
    'copper': '#b4684d',
    'diamond': '#1beada',
    'emerald': '#11a036',
    'gold': '#eecf5c',
    'iron': '#e2e8e6',
    'lapis': '#416e97',
    'netherite': '#443a3b',
    'quartz': '#e3dbcd',
    'redstone': '#971607'
};

function generateSlotGraphic(id, tag = null) {
    let cleanName = id ? id.replace('minecraft:', '') : 'unknown';
    
    // --- DYNAMIC BEDROCK TO JAVA DICTIONARY MAPPER ---
    // Instead of a hard-coded mapping, we use the one dynamically built from language files.
    if (window.BEDROCK_TO_JAVA_MAP && window.BEDROCK_TO_JAVA_MAP[cleanName]) {
        cleanName = window.BEDROCK_TO_JAVA_MAP[cleanName];
    }
    
    // --- NBT LEGACY BUCKET OVERRIDE ---
    let hasGlint = false;
    if (cleanName === 'compass' && tag && tag.LodestoneTracked !== undefined) {
        cleanName = 'lodestone_compass';
        hasGlint = true;
    } else if (tag && (tag.ench || tag.Enchantments)) {
        hasGlint = true; // Auto-apply magical glint to any enchanted gear!
    } else if (cleanName === 'bucket' && tag && tag.Damage !== undefined) {
        const dmg = tag.Damage.valueOf ? tag.Damage.valueOf() : tag.Damage;
        if (dmg === 1) cleanName = 'milk_bucket';
        else if (dmg === 8 || dmg === 9) cleanName = 'water_bucket';
        else if (dmg === 10 || dmg === 11) cleanName = 'lava_bucket';
        else if (dmg === 2) cleanName = 'cod_bucket';
        else if (dmg === 3) cleanName = 'salmon_bucket';
        else if (dmg === 4) cleanName = 'tropical_fish_bucket';
        else if (dmg === 5) cleanName = 'pufferfish_bucket';
        else if (dmg === 12) cleanName = 'axolotl_bucket';
        else if (dmg === 13) cleanName = 'tadpole_bucket';
    }
    
    const searchName = cleanName.replace(/_/g, '').toLowerCase();

    const basePath = `https://assets.mcasset.cloud/1.20.4/assets/minecraft/textures/`;
    //const basePath = `https://assets.mcasset.cloud/2.20.4/assets/minecraft/textures/`;
    // 1. Create a universal wrapper to safely hold the asset
    const wrapper = document.createElement('div');
    wrapper.style.cssText = 'width: 100%; height: 100%; position: absolute; left: 0; top: 0; display: flex; justify-content: center; align-items: center; pointer-events: none; z-index: 2;';
    
    // 2. Make an educated initial guess to save network requests (Added 'dirt' and common blocks)
    const exactBlocks = ['dirt', 'stone', 'cobblestone', 'sand', 'gravel', 'bedrock', 'obsidian', 'glass', 'ice', 'snow', 'clay', 'tuff', 'andesite', 'diorite', 'granite'];
    const isBlockGuess = searchName.includes('shulker') || searchName.includes('wool') || searchName.includes('concrete') || searchName.includes('ore') || searchName.includes('planks') || searchName.includes('log') || searchName.includes('block') || searchName.includes('stairs') || searchName.includes('slab') || searchName.includes('trapdoor') || searchName.includes('shelf') || searchName.includes('fence') || searchName.includes('gate') || searchName.includes('table') || searchName.includes('furnace') || searchName.includes('smoker') || searchName.includes('loom') || searchName.includes('pumpkin') || searchName.includes('pillar') || searchName.includes('basalt') || searchName.includes('dispenser') || searchName.includes('dropper') || searchName.includes('observer') || exactBlocks.includes(searchName);
    
    
    
    function render2DItem(itemName, isFallback = false) {
        wrapper.innerHTML = '';
        const img = document.createElement('img');
        
        const targetNetworkUrl = `${basePath}item/${itemName}.png`;
        const hasCache = window.localAssetCache.has(targetNetworkUrl);
        
        // Expose engine-level cache misses!
        if (!hasCache) console.warn(`[Engine] CACHE MISS (2D): ${targetNetworkUrl}`);
        
        img.src = hasCache ? window.localAssetCache.get(targetNetworkUrl) : targetNetworkUrl;
        
        img.style.cssText = 'width: 80%; height: 80%; object-fit: contain;';
        
        if (hasGlint) img.classList.add('enchanted-item');
        
        // --- NBT ENTITY BUCKET TINTING ---
        if (tag && tag.Variant !== undefined) {
            const variant = tag.Variant.valueOf ? tag.Variant.valueOf() : tag.Variant;
            if (cleanName === 'axolotl_bucket') {
                if (variant === 1) img.style.filter = 'sepia(0.8) hue-rotate(330deg) saturate(2) brightness(0.8)'; // Wild (Brown)
                else if (variant === 2) img.style.filter = 'sepia(0.8) hue-rotate(20deg) saturate(3) brightness(1.1)'; // Gold
                else if (variant === 3) img.style.filter = 'hue-rotate(160deg) saturate(1.5)'; // Cyan
                else if (variant === 4) img.style.filter = 'hue-rotate(220deg) saturate(1.5) brightness(0.9)'; // Blue
            } else if (cleanName === 'tropical_fish_bucket') {
                // Tropical fish variants are complex ints. We use it as a pseudo-random seed to shift the bucket hue!
                const hueShift = (variant % 360);
                img.style.filter = `hue-rotate(${hueShift}deg) saturate(1.5)`;
            }
        }
        
        img.onerror = () => {
            if (!isFallback && targetNetworkUrl.includes('/item/')) {
                render3DBlock(itemName, true);
            } else if (!targetNetworkUrl.includes('barrier.png')) {
                // Plug the leak: Force the barrier fallback to use RAM!
                const barrierUrl = `${basePath}item/barrier.png`;
                img.src = window.localAssetCache.has(barrierUrl) ? window.localAssetCache.get(barrierUrl) : barrierUrl;
            }
        };
        wrapper.appendChild(img);
        
        // --- ADD DYNAMIC ARMOR TRIM OVERLAY ---
        if (tag && tag.Trim) {
            // Safely unwrap NBT strings in case nbtify wrapped them in objects
            const rawMat = tag.Trim.Material !== undefined ? (tag.Trim.Material.valueOf ? tag.Trim.Material.valueOf() : tag.Trim.Material) : '';
            const rawPat = tag.Trim.Pattern !== undefined ? (tag.Trim.Pattern.valueOf ? tag.Trim.Pattern.valueOf() : tag.Trim.Pattern) : '';
            
            // Standardize format safely
            const materialStr = String(rawMat).replace('minecraft:', '').toLowerCase();
            const patternStr = String(rawPat).replace('minecraft:', '').toLowerCase();
            
            let armorPart = '';
            if (cleanName.includes('helmet')) armorPart = 'helmet';
            else if (cleanName.includes('chestplate')) armorPart = 'chestplate';
            else if (cleanName.includes('leggings')) armorPart = 'leggings';
            else if (cleanName.includes('boots')) armorPart = 'boots';
            
            if (armorPart && materialStr && patternStr) {
                const trimColor = TRIM_COLORS[materialStr] || '#ffffff';
                const trimOverlay = document.createElement('div');
                
                // Align perfectly with the 80% wrapper image
                trimOverlay.style.cssText = `
                    position: absolute;
                    width: 80%; height: 80%;
                    top: 0; bottom: 0; left: 0; right: 0; margin: auto;
                    background-color: ${trimColor};
                    pointer-events: none;
                    z-index: 2;
                `;
                
                // CRITICAL FIX: Bedrock does NOT have 2D trim masks! We must pull them from Java Edition's repository.
                const maskUrl = `url('https://assets.mcasset.cloud/1.20.4/assets/minecraft/textures/trims/items/${armorPart}_trim_${patternStr}.png')`;
                trimOverlay.style.webkitMaskImage = maskUrl;
                trimOverlay.style.maskImage = maskUrl;
                trimOverlay.style.webkitMaskSize = 'contain';
                trimOverlay.style.maskSize = 'contain';
                trimOverlay.style.webkitMaskRepeat = 'no-repeat';
                trimOverlay.style.maskRepeat = 'no-repeat';
                trimOverlay.style.webkitMaskPosition = 'center';
                trimOverlay.style.maskPosition = 'center';
                
                wrapper.appendChild(trimOverlay);
            }
        }
        
        // --- ADD PRECISE MASKED SURFACE GLINT ---
        if (hasGlint) {
            const glint = document.createElement('div');
            glint.className = 'glint-overlay';
            glint.style.webkitMaskImage = `url('${img.src}')`;
            glint.style.maskImage = `url('${img.src}')`;
            glint.style.zIndex = '3'; // Ensure glint is on top of the trim!
            wrapper.appendChild(glint);
        }
    }
    
    
    function render3DBlock(blockName, isFallback = false) {
        wrapper.innerHTML = '';
        
        const getUrl = (netUrl) => {
            const hasCache = window.localAssetCache.has(netUrl);
            if (!hasCache) console.warn(`[Engine] CACHE MISS (3D): ${netUrl}`);
            return hasCache ? window.localAssetCache.get(netUrl) : netUrl;
        };
        
        let topTexture = getUrl(`${basePath}block/${blockName}.png`);
        let sideTexture = getUrl(`${basePath}block/${blockName}.png`);
        let frontTexture = null;
        let topUV = 'background-size: 100% 100%;';
        let sideUV = 'background-size: 100% 100%;';
        
        // 1. Shulker Boxes (UV mapped from sprite sheet)
        if (searchName.includes('shulker')) {
            const colorMatches = blockName.match(/(white|orange|magenta|light_blue|yellow|lime|pink|gray|light_gray|cyan|purple|blue|brown|green|red|black)/);
            const color = colorMatches ? `shulker_${colorMatches[0]}` : 'shulker';
            frontTexture = sideTexture = topTexture = `${basePath}entity/shulker/${color}.png`;
            topUV = `background-size: 400% 400%; background-position: 33.33% 0%;`;
            sideUV = `background-size: 400% 400%; background-position: 0% 33.33%;`;
        }
        // 2. Logs & Stems (Different Top Texture)
        else if (searchName.includes('log') || searchName.includes('stem')) {
            topTexture = `${basePath}block/${blockName}_top.png`;
        }
        // 3. Bookshelves
        else if (searchName.includes('bookshelf')) {
            if (searchName.includes('chiseled')) {
                topTexture = `${basePath}block/chiseled_bookshelf_top.png`;
                frontTexture = `${basePath}block/chiseled_bookshelf_empty.png`;
                sideTexture = `${basePath}block/chiseled_bookshelf_side.png`;
            } else {
                topTexture = `${basePath}block/oak_planks.png`;
            }
        }
        // 4. Slabs, Stairs, Fences, Gates (Route to base material)
        else if (searchName.includes('stairs') || searchName.includes('slab') || searchName.includes('fence') || searchName.includes('gate')) {
            let baseMat = blockName.replace(/_(stairs|slab|fence|gate)/g, '');
            const woodTypes = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'bamboo', 'crimson', 'warped'];
            
            if (woodTypes.includes(baseMat)) {
                baseMat += '_planks';
            } else if (baseMat === 'stone_brick') {
                baseMat = 'stone_bricks';
            } else if (baseMat.includes('quartz')) {
                baseMat = 'quartz_block_side';
            }
            topTexture = sideTexture = `${basePath}block/${baseMat}.png`;
        }
        // 5. Workbenches & Workstations
        else if (['crafting_table', 'fletching_table', 'smithing_table', 'cartography_table', 'loom'].includes(blockName)) {
            topTexture = `${basePath}block/${blockName}_top.png`;
            sideTexture = `${basePath}block/${blockName}_side.png`;
            frontTexture = `${basePath}block/${blockName}_front.png`;
            
            if (blockName === 'cartography_table') {
                sideTexture = `${basePath}block/cartography_table_side1.png`;
                frontTexture = `${basePath}block/cartography_table_side2.png`;
            }
        }
        // 6. Furnaces & Ovens
        else if (['furnace', 'smoker', 'blast_furnace'].includes(blockName)) {
            topTexture = `${basePath}block/${blockName}_top.png`;
            sideTexture = `${basePath}block/${blockName}_side.png`;
            frontTexture = `${basePath}block/${blockName}_front_off.png`;
        }
        // 7. Hay, Bone, Pumpkins, Basalt & Pillars
        else if (['hay_block', 'bone_block'].includes(blockName) || blockName.includes('basalt') || blockName.includes('pillar') || blockName.includes('pumpkin') || blockName === 'jack_o_lantern') {
            topTexture = `${basePath}block/${blockName}_top.png`;
            sideTexture = `${basePath}block/${blockName}_side.png`;
            
            if (blockName.includes('pillar')) {
                sideTexture = `${basePath}block/${blockName}.png`;
            } else if (blockName === 'carved_pumpkin') {
                frontTexture = `${basePath}block/pumpkin_face_off.png`;
            } else if (blockName === 'jack_o_lantern') {
                frontTexture = `${basePath}block/pumpkin_face_on.png`;
            }
        }
        // 8. Redstone Components
        else if (['dispenser', 'dropper', 'observer'].includes(blockName)) {
            topTexture = `${basePath}block/${blockName}_top.png`;
            sideTexture = `${basePath}block/${blockName}_side.png`;
            frontTexture = `${basePath}block/${blockName === 'observer' ? 'observer_front' : blockName + '_front_horizontal'}.png`;
        }
        
        // Default the front face to the side texture if a unique one wasn't assigned
        if (!frontTexture) frontTexture = sideTexture;
        
        const container = document.createElement('div');
        container.className = 'mc-3d-container';
        
        // We use the side texture to validate existence
        const loader = new Image();
        loader.src = sideTexture;
        
        loader.onload = () => {
            // Strip the glints completely from the 3D rendering engine
            container.innerHTML = `
                <div class="mc-3d-face mc-3d-top" style="background-image: url('${topTexture}'); ${topUV}"></div>
                <div class="mc-3d-face mc-3d-left" style="background-image: url('${frontTexture}'); ${sideUV}"></div>
                <div class="mc-3d-face mc-3d-right" style="background-image: url('${sideTexture}'); ${sideUV}"></div>
            `;
            
            // Build a perfectly measured 2D glass stencil and float it over the cube
            if (hasGlint) {
                const unifiedGlint = document.createElement('div');
                unifiedGlint.className = 'glint-stencil-3d';
                wrapper.appendChild(unifiedGlint);
            }
        };
        
        
        loader.onerror = () => {

            // If it fails as a block, auto-morph it into a 2D item!
            if (!isFallback && !searchName.includes('shulker')) {
                render2DItem(blockName, true);
            } else if (!loader.src.includes('barrier.png')) {
                render2DItem('barrier', true); // Force barrier rendering
            }
        };
        wrapper.appendChild(container);
    }
    
    // 3. Kick off the rendering engine
    if (isBlockGuess) {
        render3DBlock(cleanName);
    } else {
        render2DItem(cleanName);
    }
    
    return wrapper;
}




// --- 4.5 DRAG AND DROP ENGINE (ZERO-GC) ---
const DragEngine = {
    active: false, canDrag: false, clone: null,
    srcSlot: -1, srcType: '', srcItem: null,
    startX: 0, startY: 0, currentX: 0, currentY: 0, pointerId: null, hasMoved: false,

    init() {
        // Use passive: false so we can prevent mobile pull-to-refresh while dragging
        document.addEventListener('pointermove', this.onMove.bind(this), { passive: false });
        document.addEventListener('pointerup', this.onUp.bind(this));
        document.addEventListener('pointercancel', this.onUp.bind(this));
    },

    onDown(e, slotElement, itemData, index, containerType) {
        if (e.button !== 0 && e.pointerType === 'mouse') return; // Left click/touch only
        this.pointerId = e.pointerId;
        this.startX = e.clientX; this.startY = e.clientY;
        this.srcSlot = index; this.srcType = containerType; this.srcItem = itemData;
        this.hasMoved = false; this.active = false;
        this.canDrag = (itemData !== null); 
        
        if (slotElement.setPointerCapture) slotElement.setPointerCapture(e.pointerId);
    },

    onMove(e) {
        if (this.pointerId !== e.pointerId) return;
        this.currentX = e.clientX; this.currentY = e.clientY;
        
        if (!this.active && this.canDrag) {
            if (Math.hypot(this.currentX - this.startX, this.currentY - this.startY) > 5) {
                this.active = true; this.hasMoved = true; this.startDrag();
            }
        } else if (!this.active && !this.canDrag) {
            if (Math.hypot(this.currentX - this.startX, this.currentY - this.startY) > 5) this.hasMoved = true;
        }
        
        if (this.active) {
            e.preventDefault(); 
            if (this.clone) this.clone.style.transform = `translate(${this.currentX}px, ${this.currentY}px)`;
        }
    },

    startDrag() {
        const originalSlot = document.querySelector(`.mc-slot[data-slot="${this.srcSlot}"][data-type="${this.srcType}"]`);
        if (originalSlot) {
            const graphic = originalSlot.querySelector('div[style*="pointer-events: none"]');
            if (graphic) {
                this.clone = graphic.cloneNode(true);
                this.clone.style.cssText = `
                    position: fixed; width: 48px; height: 48px; top: -24px; left: -24px;
                    z-index: 9999; pointer-events: none;
                    transform: translate(${this.currentX}px, ${this.currentY}px);
                `;
                document.body.appendChild(this.clone);
                originalSlot.style.opacity = '0.3';
            }
        }
    },

    onUp(e) {
        if (this.pointerId !== e.pointerId) return;
        
        if (!this.hasMoved) {
            // Was just a click - Open the Modal!
            let name = '', count = 1, damage = 0;
            if (this.srcItem) {
                 name = this.srcItem.Name.valueOf ? this.srcItem.Name.valueOf() : this.srcItem.Name;
                 count = this.srcItem.Count && this.srcItem.Count.valueOf ? this.srcItem.Count.valueOf() : (this.srcItem.Count || 1);
                 damage = this.srcItem.Damage && this.srcItem.Damage.valueOf ? this.srcItem.Damage.valueOf() : (this.srcItem.Damage || 0);
            }
            openItemModal(this.srcSlot, name, count, damage, this.srcType);
        } else if (this.active) {
            // Was a drag - Find target and Execute Drop
            if (this.clone) this.clone.style.display = 'none';
            const target = document.elementFromPoint(e.clientX, e.clientY);
            const slotTarget = target ? target.closest('.mc-slot') : null;
            
            if (slotTarget && slotTarget.dataset.type && slotTarget.dataset.slot) {
                this.executeSwap(parseInt(slotTarget.dataset.slot), slotTarget.dataset.type);
            }
            if (this.clone) { this.clone.remove(); this.clone = null; }
            renderSelectedPlayer(); // Redraw grid
        }
        
        this.active = false; this.hasMoved = false; this.canDrag = false;
        this.pointerId = null; this.srcItem = null;
    },
    
    executeSwap(tgtSlot, tgtType) {
        if (this.srcSlot === tgtSlot && this.srcType === tgtType) return;
        
        const playerIndex = document.getElementById('playerSelector').value;
        const nbt = window.cachedPlayers[playerIndex].data;
        const getList = (name) => nbt[name] || (nbt.data && nbt.data[name]) || (nbt.value && nbt.value[name]);
        
        let srcList = getList(this.srcType), tgtList = getList(tgtType);
        if (!srcList || !tgtList) return; 
        
        let srcItemRef = null, tgtItemRef = null;
        let srcItemIndex = -1, tgtItemIndex = -1;
        
        // Locate source
        if (this.srcType === 'Inventory') {
            srcItemIndex = srcList.findIndex(i => (i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : i.Slot) === this.srcSlot);
            if (srcItemIndex > -1) srcItemRef = srcList[srcItemIndex];
        } else {
            srcItemRef = srcList[this.srcSlot];
            if (srcItemRef && (!srcItemRef.Name || srcItemRef.Name === "")) srcItemRef = null;
        }
        
        // Locate target
        if (tgtType === 'Inventory') {
            tgtItemIndex = tgtList.findIndex(i => (i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : i.Slot) === tgtSlot);
            if (tgtItemIndex > -1) tgtItemRef = tgtList[tgtItemIndex];
        } else {
            tgtItemRef = tgtList[tgtSlot];
            if (tgtItemRef && (!tgtItemRef.Name || tgtItemRef.Name === "")) tgtItemRef = null;
        }
        
        // --- NESTED CONTAINER DROP LOGIC (Shulkers & Bundles) ---
        if (srcItemRef && tgtItemRef) {
            // Strip the namespace and force lowercase, but KEEP underscores so we can read bundles!
            const getExactName = (item) => {
                let n = item.Name && item.Name.valueOf ? item.Name.valueOf() : (item.Name || '');
                return n.replace('minecraft:', '').toLowerCase();
            };
            const srcName = getExactName(srcItemRef);
            const tgtName = getExactName(tgtItemRef);
            
            const isShulker = (n) => n.startsWith('shulkerbox');
            const isBundle = (n) => n.endsWith('bundle');
            const isContainer = (n) => isShulker(n) || isBundle(n);
            
            // Determine if the nesting maneuver is legal
            let allowNestedDrop = false;
            if (isContainer(tgtName)) {
                if (!isContainer(srcName)) {
                    allowNestedDrop = true; // Normal item -> Container (Legal)
                } else if (isBundle(srcName) && isShulker(tgtName)) {
                    allowNestedDrop = true; // Exception: Bundle -> Shulker Box (Legal Vanilla Parity)
                }
            }
            
            // If the nesting maneuver is legal (prevents NBT bombs)
            if (allowNestedDrop) {
                if (!tgtItemRef.tag) tgtItemRef.tag = {};
                if (!tgtItemRef.tag.Items) tgtItemRef.tag.Items = [];
                
                // Safely unwrap NBTify arrays to standard JS arrays before mapping
                let innerItems = tgtItemRef.tag.Items.valueOf ? tgtItemRef.tag.Items.valueOf() : tgtItemRef.tag.Items;
                
                // Find next available inner slot (0 to 63)
                let nextSlot = 0;
                const usedSlots = innerItems.map(i => i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : (i.Slot || 0));
                while (usedSlots.includes(nextSlot)) nextSlot++;
                
                if (nextSlot < 64) {
                    // Remove from source array
                    if (this.srcType === 'Inventory') srcList.splice(srcItemIndex, 1);
                    else srcList[this.srcSlot] = {};
                    
                    // Assign internal slot and push to unwrapped container
                    srcItemRef.Slot = nextSlot;
                    innerItems.push(srcItemRef);
                    tgtItemRef.tag.Items = innerItems; // Ensure the tag points to the JS array
                    
                    printLog(`[Engine] Dropped ${srcName} into ${tgtName} at internal slot ${nextSlot}`, 'info');
                    
                    // Inform Web Worker to copy the insertion
                    window.worker.postMessage({
                        type: 'NESTED_DROP',
                        payload: { playerId: window.cachedPlayers[playerIndex].id, srcSlot: this.srcSlot, srcType: this.srcType, tgtSlot, tgtType, nextSlot }
                    });
                    return; // End early, do not execute normal swap!
                }
            }
        }
        
        // Execute strict Memory Reference Swap (Preserves NBTify Prototypes)
        if (tgtItemRef) {
            if (this.srcType === 'Inventory') tgtItemRef.Slot = this.srcSlot; else delete tgtItemRef.Slot;
            if (tgtType === 'Inventory') srcItemRef.Slot = tgtSlot; else delete srcItemRef.Slot;
            
            if (this.srcType === 'Inventory') srcList[srcItemIndex] = tgtItemRef; else srcList[this.srcSlot] = tgtItemRef;
            if (tgtType === 'Inventory') tgtList[tgtItemIndex] = srcItemRef; else tgtList[tgtSlot] = srcItemRef;
        } else {
            if (this.srcType === 'Inventory') srcList.splice(srcItemIndex, 1); else srcList[this.srcSlot] = {};
            
            if (tgtType === 'Inventory') { srcItemRef.Slot = tgtSlot; tgtList.push(srcItemRef); } 
            else { delete srcItemRef.Slot; tgtList[tgtSlot] = srcItemRef; }
        }
        
        printLog(`[Engine] Swapped item from ${this.srcType}[${this.srcSlot}] to ${tgtType}[${tgtSlot}]`, 'info');
        
        // Command background WASM to apply identical pointer swap
        window.worker.postMessage({
            type: 'SWAP_SLOTS',
            payload: { playerId: window.cachedPlayers[playerIndex].id, srcSlot: this.srcSlot, srcType: this.srcType, tgtSlot, tgtType }
        });
    }
};

document.addEventListener('DOMContentLoaded', () => DragEngine.init());

// --- 5. RENDER ENGINE ---
const MAX_DURABILITY = {
    // Standard Tools
    'wooden_sword': 59, 'wooden_pickaxe': 59, 'wooden_axe': 59, 'wooden_shovel': 59, 'wooden_hoe': 59,
    'stone_sword': 131, 'stone_pickaxe': 131, 'stone_axe': 131, 'stone_shovel': 131, 'stone_hoe': 131,
    'copper_sword': 191, 'copper_pickaxe': 191, 'copper_axe': 191, 'copper_shovel': 191, 'copper_hoe': 191,
    'iron_sword': 250, 'iron_pickaxe': 250, 'iron_axe': 250, 'iron_shovel': 250, 'iron_hoe': 250,
    'golden_sword': 32, 'golden_pickaxe': 32, 'golden_axe': 32, 'golden_shovel': 32, 'golden_hoe': 32,
    'diamond_sword': 1561, 'diamond_pickaxe': 1561, 'diamond_axe': 1561, 'diamond_shovel': 1561, 'diamond_hoe': 1561,
    'netherite_sword': 2031, 'netherite_pickaxe': 2031, 'netherite_axe': 2031, 'netherite_shovel': 2031, 'netherite_hoe': 2031,
    
    // Armor
    'leather_helmet': 55, 'leather_chestplate': 80, 'leather_leggings': 75, 'leather_boots': 65,
    'chainmail_helmet': 165, 'chainmail_chestplate': 240, 'chainmail_leggings': 225, 'chainmail_boots': 195,
    'iron_helmet': 165, 'iron_chestplate': 240, 'iron_leggings': 225, 'iron_boots': 195,
    'golden_helmet': 77, 'golden_chestplate': 112, 'golden_leggings': 105, 'golden_boots': 91,
    'diamond_helmet': 363, 'diamond_chestplate': 528, 'diamond_leggings': 495, 'diamond_boots': 429,
    'netherite_helmet': 407, 'netherite_chestplate': 592, 'netherite_leggings': 555, 'netherite_boots': 481,
    'turtle_helmet': 276, 'wolf_armor': 64,
    
    // Education Edition & Misc
    'glow_stick': 64, 'sparkler': 64,
    'bow': 384, 'crossbow': 326, 'trident': 250, 'shield': 336, 'elytra': 432,
    'fishing_rod': 64, 'flint_and_steel': 64, 'shears': 238, 'brush': 64, 
    'carrot_on_a_stick': 25, 'warped_fungus_on_a_stick': 100, 'mace': 500
};


function renderSelectedPlayer() {
    const mainGrid = document.getElementById('mainInventoryGrid');
    const hotbarGrid = document.getElementById('hotbarGrid');
    const armorGrid = document.getElementById('armorGrid');
    const offhandGrid = document.getElementById('offhandGrid');
    
    if (mainGrid) mainGrid.innerHTML = '';
    if (hotbarGrid) hotbarGrid.innerHTML = '';
    if (armorGrid) armorGrid.innerHTML = '';
    if (offhandGrid) offhandGrid.innerHTML = '';
    
    const playerIndex = document.getElementById('playerSelector').value;
    if (playerIndex === "") return;
    const player = window.cachedPlayers[playerIndex];
    
    const nbt = player.data;
    
    // Helper to safely extract nbtify root structures
    const getList = (name) => {
        let list = nbt[name];
        if (!list && nbt.data) list = nbt.data[name];
        if (!list && nbt.value) list = nbt.value[name];
        return list || [];
    };
    
    const inventory = getList('Inventory');
    const armor = getList('Armor');
    const offhand = getList('Offhand');
    
    
    
    // Sync the global trackers so the modal knows what to open
    window.currentInventory = inventory;
    window.currentArmor = armor;
    
    
    const drawSlot = (targetGrid, itemData, index, containerType) => {
        const slotDiv = document.createElement('div');
        slotDiv.className = 'mc-slot';
        slotDiv.style.aspectRatio = "1";
        slotDiv.style.width = "100%";
        slotDiv.style.touchAction = "none"; // CRITICAL: Prevents mobile pull-to-refresh while dragging
        slotDiv.dataset.slot = index;
        slotDiv.dataset.type = containerType;

        
        let isValidItem = itemData && itemData.Name;
        // Bedrock sometimes leaves empty string Names for empty armor slots
        if (isValidItem && (itemData.Name.valueOf ? itemData.Name.valueOf() : itemData.Name) === "") {
            isValidItem = false;
        }
        
        if (isValidItem) {
            const itemName = itemData.Name.valueOf ? itemData.Name.valueOf() : itemData.Name;
            const cleanName = itemName.replace('minecraft:', '');
            const count = itemData.Count && itemData.Count.valueOf ? itemData.Count.valueOf() : (itemData.Count || 1);
            const damage = itemData.Damage && itemData.Damage.valueOf ? itemData.Damage.valueOf() : (itemData.Damage || 0);
            
            let displayName = cleanName;
            let uiElementsHtml = '';
            
            if (itemData.tag) {
                if (itemData.tag.display) {
                    if (itemData.tag.display.Name) {
                        displayName = itemData.tag.display.Name.valueOf ? itemData.tag.display.Name.valueOf() : itemData.tag.display.Name;
                    }
                    slotDiv.style.border = "2px solid var(--mc-green)";
                }
                
                // Authentic Bedrock Lock Triangles
                const lockTag = itemData.tag['minecraft:item_lock'];
                if (lockTag) {
                    let lockMode = '';
                    if (typeof lockTag === 'object' && lockTag.mode) {
                        lockMode = lockTag.mode.valueOf ? lockTag.mode.valueOf() : lockTag.mode;
                    } else if (lockTag.valueOf && typeof lockTag.valueOf() === 'number') {
                        lockMode = lockTag.valueOf() === 1 ? 'lock_in_slot' : 'lock_in_inventory';
                    }
                    
                    if (lockMode === 'lock_in_slot') {
                        uiElementsHtml += '<div class="lock-indicator lock-slot"></div>';
                    } else if (lockMode === 'lock_in_inventory') {
                        uiElementsHtml += '<div class="lock-indicator lock-inv"></div>';
                    }
                }
            }
            
            // --- DURABILITY BAR LOGIC ---
            let durabilityHtml = '';
            if (MAX_DURABILITY[cleanName] && damage > 0) {
                const maxDmg = MAX_DURABILITY[cleanName];
                const percentLeft = Math.max(0, (maxDmg - damage) / maxDmg);
                
                // Dynamically calculate color: Green (120) to Red (0) based on percentage
                const hue = Math.floor(percentLeft * 120); 
                const barColor = `hsl(${hue}, 100%, 50%)`;
                
                durabilityHtml = `
                    <div style="position: absolute; bottom: 4px; left: 8%; width: 84%; height: 3px; background: rgba(0,0,0,0.8); z-index: 5;">
                        <div style="width: ${percentLeft * 100}%; height: 100%; background: ${barColor};"></div>
                    </div>
                `;
            }

            // Pass the NBT tag so the engine can render specific entity variants!
            const graphicElement = generateSlotGraphic(cleanName, itemData.tag);
            
            slotDiv.innerHTML = `
                ${uiElementsHtml}
                ${durabilityHtml}
                <span style="position: absolute; bottom: ${durabilityHtml ? '8px' : '2px'}; right: 4px; font-size: 0.8rem; color: #fff; text-shadow: 2px 2px 0 #000; font-weight: bold; z-index: 4;">${count > 1 ? count : ''}</span>
            `;
            // Append the DOM node safely
            slotDiv.appendChild(graphicElement);
            
            
            
            slotDiv.addEventListener('pointerdown', (e) => DragEngine.onDown(e, slotDiv, itemData, index, containerType));
            }
            else {
                
                slotDiv.addEventListener('pointerdown', (e) => DragEngine.onDown(e, slotDiv, null, index, containerType));
            }
            targetGrid.appendChild(slotDiv);
    };
    
    // Draw Armor (4 slots: Helmet, Chestplate, Leggings, Boots)
    for (let i = 0; i < 4; i++) {
        if (armorGrid) drawSlot(armorGrid, armor[i], i, 'Armor');
    }
    
    // Draw Offhand (1 slot)
    if (offhandGrid) drawSlot(offhandGrid, offhand[0], 0, 'Offhand');
    
    // Draw Main Inventory (Slots 9-35)
    for (let i = 9; i < 36; i++) {
        const item = inventory.find(a => (a.Slot && a.Slot.valueOf ? a.Slot.valueOf() : a.Slot) === i);
        if (mainGrid) drawSlot(mainGrid, item, i, 'Inventory');
    }

    // Draw Hotbar (Slots 0-8)
    for (let i = 0; i < 9; i++) {
        const item = inventory.find(a => (a.Slot && a.Slot.valueOf ? a.Slot.valueOf() : a.Slot) === i);
        if (hotbarGrid) drawSlot(hotbarGrid, item, i, 'Inventory');
    }
}


document.getElementById('playerSelector').addEventListener('change', renderSelectedPlayer);


// --- 6. ITEM EDITOR MODAL LOGIC ---
window.currentModalTab = 'gui';

function switchModalTab(tab) {
    window.currentModalTab = tab;
    
    // Define all available views and buttons
    const views = {
        'gui': document.getElementById('modalGuiView'),
        'map_settings': document.getElementById('modalMapSettingsView'),
        'map_art': document.getElementById('modalMapArtView'),
        'raw': document.getElementById('modalRawView')
    };
    
    const btns = {
        'gui': document.getElementById('tabGuiBtn'),
        'map_settings': document.getElementById('tabMapSettingsBtn'),
        'map_art': document.getElementById('tabMapArtBtn'),
        'raw': document.getElementById('tabRawBtn')
    };

    // Reset all tabs to hidden and inactive
    for (const key in views) {
        if (views[key]) views[key].style.display = 'none';
        if (btns[key]) btns[key].style.background = 'var(--mc-ui-bg)';
    }

    // Activate the selected tab (strictly preserving flex column layout)
    if (views[tab]) views[tab].style.display = 'flex';
    if (btns[tab]) btns[tab].style.background = 'var(--mc-slot-bg)';
}



function switchRibbonTab(tabName) {
    document.querySelectorAll('.ribbon-view').forEach(view => view.classList.remove('active'));
    document.querySelectorAll('.ribbon-btn').forEach(btn => btn.classList.remove('active'));
    
    const targetView = document.getElementById(`view-${tabName}`);
    if (targetView) targetView.classList.add('active');
    
    const targetBtn = document.querySelector(`.ribbon-btn[onclick="switchRibbonTab('${tabName}')"]`);
    if (targetBtn) targetBtn.classList.add('active');
}



function openItemModal(slotIndex, currentId, currentCount, currentDamage, containerType) {
    // Reset the modal UI to default states so previous edits don't haunt us!
    switchModalTab('gui');
    switchRibbonTab('core');

    document.getElementById('editItemSlot').value = slotIndex;
    document.getElementById('editItemContainerType').value = containerType;
    document.getElementById('editItemId').value = currentId;
    document.getElementById('editItemCount').value = currentCount;
    
    // Trigger the dynamic damage dropdown using the passed arguments
    updateDamageUI(currentId, currentDamage);
    
    // --- DYNAMIC CONTAINER & LOOT SETUP ---
    const safeId = (currentId || '').toLowerCase().replace(/_/g, '');
    const cleanId = safeId.replace('minecraft:', ''); // Strip namespace for strict matching
    const isNested = safeId.includes('shulker') || safeId.includes('bundle');
    const isLoot = safeId.includes('chest') || safeId.includes('barrel') || safeId.includes('hopper') || safeId.includes('dispenser') || safeId.includes('dropper') || safeId.includes('vault');
    const isContainerTabActive = isNested || isLoot;
    
    // Sniff for Maps (both empty and filled) strictly using the clean ID
    window.isMapActive = cleanId === 'filledmap' || cleanId === 'map' || cleanId === 'emptymap';

    
    const containerTabBtn = document.getElementById('tabContainerBtn');
    const mapSettingsBtn = document.getElementById('tabMapSettingsBtn');
    const mapArtBtn = document.getElementById('tabMapArtBtn');
    const nestedView = document.getElementById('containerNestedView');
    const lootView = document.getElementById('containerLootView');
    
    // Toggle Map UI Tabs
    if (mapSettingsBtn) mapSettingsBtn.style.display = window.isMapActive ? 'block' : 'none';
    if (mapArtBtn) mapArtBtn.style.display = window.isMapActive ? 'block' : 'none';
    
    if (isContainerTabActive) {
        containerTabBtn.style.display = 'inline-block';
        
        let existingItem = null;
        if (containerType === 'Armor') {
            existingItem = window.currentArmor[slotIndex];
        } else {
            existingItem = window.currentInventory.find(i => (i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : i.Slot) === slotIndex);
        }
        
        if (isNested) {
            if (nestedView) nestedView.style.display = 'block';
            if (lootView) lootView.style.display = 'none';
            window.activeNestedContainerType = safeId.includes('bundle') ? 'bundle' : 'shulker';
            
            window.activeNestedItems = [];
            if (existingItem && existingItem.tag && existingItem.tag.Items) {
                // Deep clone the array so we don't accidentally mutate the live cache before saving
                const sourceItems = existingItem.tag.Items.valueOf ? existingItem.tag.Items.valueOf() : existingItem.tag.Items;
                window.activeNestedItems = JSON.parse(JSON.stringify(sourceItems));
            }
            renderNestedGrid();
        } else if (isLoot) {
            if (nestedView) nestedView.style.display = 'none';
            if (lootView) lootView.style.display = 'block';
            window.activeNestedItems = [];
            
            document.getElementById('editLootTable').value = '';
            document.getElementById('editLootSeed').value = '';
            
            if (existingItem && existingItem.tag && existingItem.tag.BlockEntityTag) {
                const be = existingItem.tag.BlockEntityTag;
                if (be.LootTable) {
                    document.getElementById('editLootTable').value = be.LootTable.valueOf ? be.LootTable.valueOf() : be.LootTable;
                }
                if (be.LootTableSeed !== undefined) {
                    document.getElementById('editLootSeed').value = be.LootTableSeed.valueOf ? be.LootTableSeed.valueOf() : be.LootTableSeed;
                }
            }
        }
    } else {
        containerTabBtn.style.display = 'none';
        window.activeNestedItems = [];
    }

    
    
    
    
    // Fetch deep NBT directly from cache for advanced properties
    const playerIndex = document.getElementById('playerSelector').value;
    const nbt = window.cachedPlayers[playerIndex].data;
    let targetList = nbt[containerType] || nbt.data?.[containerType] || nbt.value?.[containerType];
    
    let existingItem = null;
    if (targetList) {
        existingItem = containerType === 'Inventory' ?
            targetList.find(i => (i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : i.Slot) === slotIndex) :
            targetList[slotIndex];
    }
    
        let customName = "";
    let loreText = "";
    
    let repairCostVal = "0"; // Default new/empty items to 0
    if (existingItem && existingItem.tag && existingItem.tag.RepairCost !== undefined) {
        repairCostVal = existingItem.tag.RepairCost.valueOf ? existingItem.tag.RepairCost.valueOf() : existingItem.tag.RepairCost;
    }
    document.getElementById('editItemRepairCost').value = repairCostVal;
    
    // Safely extract Display Name and Lore if they exist
    if (existingItem && existingItem.tag && existingItem.tag.display) {
        if (existingItem.tag.display.Name) {
            customName = existingItem.tag.display.Name.valueOf ? existingItem.tag.display.Name.valueOf() : existingItem.tag.display.Name;
        }
        if (existingItem.tag.display.Lore) {
            const loreArray = existingItem.tag.display.Lore.valueOf ? existingItem.tag.display.Lore.valueOf() : existingItem.tag.display.Lore;
            if (Array.isArray(loreArray)) loreText = loreArray.map(l => l.valueOf ? l.valueOf() : l).join('\n');
        }
    }
    
    document.getElementById('editItemCustomName').value = customName;
    document.getElementById('editItemLore').value = loreText;
    
    // Populate Enchantments List & Dropdown
    populateEnchantDropdown();
    const enchList = document.getElementById('enchantmentsList');
    enchList.innerHTML = '';
    if (existingItem && existingItem.tag && existingItem.tag.ench) {
        const enchants = existingItem.tag.ench.valueOf ? existingItem.tag.ench.valueOf() : existingItem.tag.ench;
        if (Array.isArray(enchants)) {
            enchants.forEach(e => {
                const eId = e.id !== undefined && e.id.valueOf ? e.id.valueOf() : e.id;
                const eLvl = e.lvl !== undefined && e.lvl.valueOf ? e.lvl.valueOf() : e.lvl;
                addEnchantToList(eId, eLvl);
            });
        }
    }
    
    // Populate Rules View
    let isUnbreakable = false;
    let isKeepOnDeath = false;
    let itemLockMode = 'none';
    
    if (existingItem && existingItem.tag) {
        if (existingItem.tag.Unbreakable) isUnbreakable = true;
        
        // Handle both older Byte and modern Component formats
        if (existingItem.tag['minecraft:keep_on_death'] || existingItem.tag.KeepOnDeath) {
            isKeepOnDeath = true;
        }
        
        const lockTag = existingItem.tag['minecraft:item_lock'];
        if (lockTag) {
            if (typeof lockTag === 'object' && lockTag.mode) {
                itemLockMode = lockTag.mode.valueOf ? lockTag.mode.valueOf() : lockTag.mode;
            } else if (lockTag.valueOf && typeof lockTag.valueOf() === 'number') {
                if (lockTag.valueOf() === 1) itemLockMode = 'lock_in_slot';
                else if (lockTag.valueOf() === 2) itemLockMode = 'lock_in_inventory';
            }
        }
    }
    
    document.getElementById('editRuleUnbreakable').checked = isUnbreakable;
    document.getElementById('editRuleKeepOnDeath').checked = isKeepOnDeath;
    document.getElementById('editRuleItemLock').value = itemLockMode;
    
    // Populate Armor/Gear View
    let trimPattern = "";
    let trimMaterial = "";
    let customColorHex = "";
    
    if (existingItem && existingItem.tag) {
        if (existingItem.tag.Trim) {
            if (existingItem.tag.Trim.Pattern) trimPattern = existingItem.tag.Trim.Pattern.valueOf ? existingItem.tag.Trim.Pattern.valueOf() : existingItem.tag.Trim.Pattern;
            if (existingItem.tag.Trim.Material) trimMaterial = existingItem.tag.Trim.Material.valueOf ? existingItem.tag.Trim.Material.valueOf() : existingItem.tag.Trim.Material;
        }
        
        if (existingItem.tag.customColor !== undefined) {
            let colorInt = existingItem.tag.customColor.valueOf ? existingItem.tag.customColor.valueOf() : existingItem.tag.customColor;
            // Convert Signed Int to 6-character Hex string
            customColorHex = "#" + (colorInt & 0xFFFFFF).toString(16).padStart(6, '0').toUpperCase();
        }
    }
    
    document.getElementById('editTrimPattern').value = trimPattern;
    document.getElementById('editTrimMaterial').value = trimMaterial;
    document.getElementById('editCustomColorHex').value = customColorHex;
    document.getElementById('editCustomColorPicker').value = customColorHex || "#000000";
    
    // Populate Blocks View
    document.getElementById('canPlaceList').innerHTML = '';
    document.getElementById('canDestroyList').innerHTML = '';
    
    if (existingItem && existingItem.tag) {
        if (existingItem.tag.CanPlaceOn) {
            const placeArr = existingItem.tag.CanPlaceOn.valueOf ? existingItem.tag.CanPlaceOn.valueOf() : existingItem.tag.CanPlaceOn;
            if (Array.isArray(placeArr)) placeArr.forEach(b => addBlockRule('Place', b.valueOf ? b.valueOf() : b));
        }
        if (existingItem.tag.CanDestroy) {
            const destroyArr = existingItem.tag.CanDestroy.valueOf ? existingItem.tag.CanDestroy.valueOf() : existingItem.tag.CanDestroy;
            if (Array.isArray(destroyArr)) destroyArr.forEach(b => addBlockRule('Destroy', b.valueOf ? b.valueOf() : b));
        }
        
        if (existingItem.tag.BlockEntityTag) {
            const beTag = existingItem.tag.BlockEntityTag;
            if (beTag.FrontText && beTag.FrontText.Text) {
                document.getElementById('editSignFront').value = beTag.FrontText.Text.valueOf ? beTag.FrontText.Text.valueOf() : beTag.FrontText.Text;
            }
            if (beTag.BackText && beTag.BackText.Text) {
                document.getElementById('editSignBack').value = beTag.BackText.Text.valueOf ? beTag.BackText.Text.valueOf() : beTag.BackText.Text;
            }
        }
        
        // Populate Potions View
        document.getElementById('potionEffectsList').innerHTML = '';
        if (existingItem.tag.custom_potion_effects) {
            const effects = existingItem.tag.custom_potion_effects.valueOf ? existingItem.tag.custom_potion_effects.valueOf() : existingItem.tag.custom_potion_effects;
            if (Array.isArray(effects)) {
                effects.forEach(eff => {
                    const id = eff.Id !== undefined ? (eff.Id.valueOf ? eff.Id.valueOf() : eff.Id) : 0;
                    const amp = eff.Amplifier !== undefined ? (eff.Amplifier.valueOf ? eff.Amplifier.valueOf() : eff.Amplifier) : 0;
                    const dur = eff.Duration !== undefined ? (eff.Duration.valueOf ? eff.Duration.valueOf() : eff.Duration) : 0;
                    const showPart = eff.ShowParticles !== undefined ? (eff.ShowParticles.valueOf ? eff.ShowParticles.valueOf() : eff.ShowParticles) : 1;
                    addPotionEffect(id, amp, dur, showPart === 1);
                });
            }
        }
        
        // Populate Stew View
        document.getElementById('stewEffectsList').innerHTML = '';
        if (existingItem.tag.effects) {
            const stewEffects = existingItem.tag.effects.valueOf ? existingItem.tag.effects.valueOf() : existingItem.tag.effects;
            if (Array.isArray(stewEffects)) {
                stewEffects.forEach(eff => {
                    const id = eff.effect !== undefined ? (eff.effect.valueOf ? eff.effect.valueOf() : eff.effect) : 0;
                    const dur = eff.effect_duration !== undefined ? (eff.effect_duration.valueOf ? eff.effect_duration.valueOf() : eff.effect_duration) : 0;
                    addStewEffect(id, dur);
                });
            }
        }

        // Populate Spawner View
        document.getElementById('editSpawnerMobId').value = '';
        document.getElementById('editSpawnerCount').value = '';
        document.getElementById('editSpawnerRange').value = '';
        document.getElementById('editSpawnerMin').value = '';
        document.getElementById('editSpawnerMax').value = '';
        document.getElementById('editSpawnerNearby').value = '';
        document.getElementById('editSpawnerPlayerRange').value = '';

        if (existingItem.tag && existingItem.tag.BlockEntityTag) {
            const bet = existingItem.tag.BlockEntityTag.valueOf ? existingItem.tag.BlockEntityTag.valueOf() : existingItem.tag.BlockEntityTag;
            const getVal = (val) => val !== undefined ? (val.valueOf ? val.valueOf() : val) : '';
            
            document.getElementById('editSpawnerMobId').value = getVal(bet.EntityIdentifier);
            document.getElementById('editSpawnerCount').value = getVal(bet.SpawnCount);
            document.getElementById('editSpawnerRange').value = getVal(bet.SpawnRange);
            document.getElementById('editSpawnerMin').value = getVal(bet.MinSpawnDelay);
            document.getElementById('editSpawnerMax').value = getVal(bet.MaxSpawnDelay);
            document.getElementById('editSpawnerNearby').value = getVal(bet.MaxNearbyEntities);
            document.getElementById('editSpawnerPlayerRange').value = getVal(bet.RequiredPlayerRange);
        }

        // Populate Maps View
        document.getElementById('editMapUuid').value = '';
        if (document.getElementById('editMapIndex')) document.getElementById('editMapIndex').value = '';
        if (document.getElementById('editMapScaling')) document.getElementById('editMapScaling').checked = false;
        if (document.getElementById('editMapTarget')) document.getElementById('editMapTarget').value = '';
        
        const initMapBtn = document.getElementById('initMapBtn');
        let hasMapData = false;
        
        // Reset Map Art Viewport safely
        const mapArtCanvas = document.getElementById('mapArtCanvas');
        if (mapArtCanvas) mapArtCanvas.getContext('2d').clearRect(0, 0, 128, 128);
        
        const activeImg = document.getElementById('mapActiveImage');
        if (activeImg) {
            activeImg.src = '';
            activeImg.style.display = 'none';
            activeImg.style.transform = 'translate(0px, 0px) scale(1)'; // Reset transform
        }
        
        const hint = document.getElementById('mapViewportHint');
        if (hint) {
            hint.style.display = 'block';
            hint.innerHTML = 'Upload an image<br>Drag & Pinch to pan/zoom';
        }

        if (existingItem.tag) {
            if (existingItem.tag.map_uuid !== undefined) {
                hasMapData = true;
                document.getElementById('editMapUuid').value = existingItem.tag.map_uuid.valueOf ? existingItem.tag.map_uuid.valueOf() : existingItem.tag.map_uuid;
            }
            if (existingItem.tag.map_name_index !== undefined && document.getElementById('editMapIndex')) {
                document.getElementById('editMapIndex').value = existingItem.tag.map_name_index.valueOf ? existingItem.tag.map_name_index.valueOf() : existingItem.tag.map_name_index;
            }
            if (existingItem.tag.map_is_scaling !== undefined && document.getElementById('editMapScaling')) {
                const scaling = existingItem.tag.map_is_scaling.valueOf ? existingItem.tag.map_is_scaling.valueOf() : existingItem.tag.map_is_scaling;
                document.getElementById('editMapScaling').checked = (scaling === 1);
            }
        }
        
        // Toggle Init Map Button visibility
        if (initMapBtn) initMapBtn.style.display = (window.isMapActive && !hasMapData) ? 'block' : 'none';
        
        // Auto-load existing Map Art from LevelDB
        if (window.isMapActive && hasMapData) {
            window.loadMapFromDB();
        }

        
        // Populate Instrument View

        document.getElementById('editInstrumentTag').value = '';
        if (existingItem.tag && existingItem.tag.instrument) {
            document.getElementById('editInstrumentTag').value = existingItem.tag.instrument.valueOf ? existingItem.tag.instrument.valueOf() : existingItem.tag.instrument;
        }
        
        // Populate Fireworks View
        document.getElementById('fireworkExplosionsList').innerHTML = '';
        
        document.getElementById('editFireworkFlight').value = '';
        if (existingItem.tag && existingItem.tag.Fireworks) {
            const fw = existingItem.tag.Fireworks;
            if (fw.Flight !== undefined) document.getElementById('editFireworkFlight').value = fw.Flight.valueOf ? fw.Flight.valueOf() : fw.Flight;
            
            const explosions = fw.Explosions ? (fw.Explosions.valueOf ? fw.Explosions.valueOf() : fw.Explosions) : [];
            if (Array.isArray(explosions)) {
                explosions.forEach(ex => {
                    const shape = ex.FireworkType !== undefined ? (ex.FireworkType.valueOf ? ex.FireworkType.valueOf() : ex.FireworkType) : 0;
                    const trail = ex.FireworkTrail !== undefined ? (ex.FireworkTrail.valueOf ? ex.FireworkTrail.valueOf() : ex.FireworkTrail) : 0;
                    const flicker = ex.FireworkFlicker !== undefined ? (ex.FireworkFlicker.valueOf ? ex.FireworkFlicker.valueOf() : ex.FireworkFlicker) : 0;
                    const colors = ex.FireworkColor ? (ex.FireworkColor.valueOf ? ex.FireworkColor.valueOf() : ex.FireworkColor) : [15];
                    const fades = ex.FireworkFade ? (ex.FireworkFade.valueOf ? ex.FireworkFade.valueOf() : ex.FireworkFade) : [0];
                    addFireworkExplosion(shape, trail, flicker, colors[0] || 0, fades[0] || 0);
                });
            }
        }
        
        // Populate Entity View
        const variantSelect = document.getElementById('editEntityVariant');
        const variantCustom = document.getElementById('editEntityVariantCustom');
        const variantHint = document.getElementById('entityVariantHint');
        
        let variantVal = "";
        if (existingItem.tag && existingItem.tag.Variant !== undefined) {
            variantVal = existingItem.tag.Variant.valueOf ? existingItem.tag.Variant.valueOf() : existingItem.tag.Variant;
        }
        
        if (variantVal !== "") {
            if ([0, 1, 2, 3, 4].includes(parseInt(variantVal))) {
                variantSelect.value = variantVal;
                variantCustom.style.display = 'none';
                if (variantHint) variantHint.style.display = 'none';
            } else {
                variantSelect.value = 'custom';
                variantCustom.style.display = 'block';
                variantCustom.value = variantVal;
                if (variantHint) variantHint.style.display = 'block';
                
                // Immediately unpack the value into the dropdowns!
                if (window.reverseTropicalFishVariant) window.reverseTropicalFishVariant();
            }
        } else {
            variantSelect.value = "";
            variantCustom.style.display = 'none';
            if (variantHint) variantHint.style.display = 'none';
        }
        
        // Populate Banners/Shields View
        document.getElementById('bannerPatternsList').innerHTML = '';
        
        let baseColorVal = "";
        if (existingItem.tag.Base !== undefined) {
            baseColorVal = existingItem.tag.Base.valueOf ? existingItem.tag.Base.valueOf() : existingItem.tag.Base;
        }
        document.getElementById('editShieldBaseColor').value = baseColorVal;
        
        if (existingItem.tag.Patterns) {
            const patterns = existingItem.tag.Patterns.valueOf ? existingItem.tag.Patterns.valueOf() : existingItem.tag.Patterns;
            if (Array.isArray(patterns)) {
                patterns.forEach(p => {
                    const pCode = p.Pattern !== undefined ? (p.Pattern.valueOf ? p.Pattern.valueOf() : p.Pattern) : 'b';
                    const cCode = p.Color !== undefined ? (p.Color.valueOf ? p.Color.valueOf() : p.Color) : 0;
                    addBannerPattern(pCode, cCode);
                });
            }
        }
        updateBannerPreview();
        
        // Populate Books View
        if (existingItem.tag.title) {
            document.getElementById('editBookTitle').value = existingItem.tag.title.valueOf ? existingItem.tag.title.valueOf() : existingItem.tag.title;
        } else {
            document.getElementById('editBookTitle').value = '';
        }
        
        if (existingItem.tag.author) {
            document.getElementById('editBookAuthor').value = existingItem.tag.author.valueOf ? existingItem.tag.author.valueOf() : existingItem.tag.author;
        } else {
            document.getElementById('editBookAuthor').value = '';
        }
        
        if (existingItem.tag.pages) {
            const pagesArr = existingItem.tag.pages.valueOf ? existingItem.tag.pages.valueOf() : existingItem.tag.pages;
            if (Array.isArray(pagesArr)) {
                // Extract strings and join them with the page break delimiter
                const joinedPages = pagesArr.map(p => p.valueOf ? p.valueOf() : p).join('\n---\n');
                document.getElementById('editBookPages').value = joinedPages;
            }
        } else {
            document.getElementById('editBookPages').value = '';
        }
    }
    
    // Populate the Raw NBT Diagnostic Viewer
    
    
    
    const rawTextarea = document.getElementById('editItemRawNbt');
    
    if (existingItem) {
        // Safely stringify the NBT object, stripping the nbtify wrappers for readability
        const safeNbtStr = JSON.stringify(existingItem, (key, value) => {
            if (typeof value === 'bigint') return value.toString();
            if (value && typeof value.valueOf === 'function' && typeof value.valueOf() !== 'object') {
                return value.valueOf();
            }
            return value;
        }, 4);
        rawTextarea.value = safeNbtStr;
    } else {
        rawTextarea.value = "{\n  // Empty Slot\n}";
    }
    
    document.getElementById('itemEditorModal').style.display = 'flex';
}

function closeItemModal() {
    document.getElementById('itemEditorModal').style.display = 'none';
}


function saveItemEdit() {
    if (window.currentModalTab === 'raw') {
        printLog('Raw NBT saving is disabled to prevent Bedrock binary type corruption.', 'error');
        closeItemModal();
        return;
    }
    
    const slot = parseInt(document.getElementById('editItemSlot').value);
    const containerType = document.getElementById('editItemContainerType').value;
    const newId = document.getElementById('editItemId').value.trim();
    
    let newCount = parseInt(document.getElementById('editItemCount').value);
    if (isNaN(newCount) || newCount < 1) newCount = 1;
    
    const numInput = document.getElementById('editItemDamage');
    const selInput = document.getElementById('editItemDamageSelect');
    const newDamage = parseInt(selInput.style.display === 'block' ? selInput.value : numInput.value) || 0;
    
    
        const finalId = (newId && !newId.startsWith('minecraft:')) ? 'minecraft:' + newId : newId;
    const playerIndex = document.getElementById('playerSelector').value;
    const playerId = window.cachedPlayers[playerIndex].id;
    
    const newRepairCost = document.getElementById('editItemRepairCost').value;
    const newCustomName = document.getElementById('editItemCustomName').value.trim();

    const newLore = document.getElementById('editItemLore').value.split('\n').filter(l => l.trim() !== '');
    
    const newEnchants = [];
    document.querySelectorAll('.ench-row').forEach(row => {
        const id = parseInt(row.dataset.id);
        const lvl = parseInt(row.dataset.lvl);
        if (!isNaN(id) && !isNaN(lvl)) newEnchants.push({ id, lvl });
    });
    
    const ruleUnbreakable = document.getElementById('editRuleUnbreakable').checked;
    const ruleKeepOnDeath = document.getElementById('editRuleKeepOnDeath').checked;
    const ruleItemLock = document.getElementById('editRuleItemLock').value;
    
    const trimPattern = document.getElementById('editTrimPattern').value.trim();
    const trimMaterial = document.getElementById('editTrimMaterial').value.trim();
    const colorHexInput = document.getElementById('editCustomColorHex').value.trim();
    
    let customColorInt = null;
    if (colorHexInput && colorHexInput.match(/^#[0-9a-fA-F]{6}$/)) {
        customColorInt = parseInt(colorHexInput.replace('#', ''), 16);
    }
    
    const newCanPlaceOn = Array.from(document.querySelectorAll('.block-rule-place')).map(row => row.dataset.id);
    const newCanDestroy = Array.from(document.querySelectorAll('.block-rule-destroy')).map(row => row.dataset.id);
    
    const signFrontText = document.getElementById('editSignFront').value;
    const signBackText = document.getElementById('editSignBack').value;
    
    const customPotionEffects = Array.from(document.querySelectorAll('.potion-effect-row')).map(row => ({
        Id: parseInt(row.dataset.effectId),
        Amplifier: parseInt(row.dataset.amp),
        Duration: parseInt(row.dataset.duration),
        ShowParticles: parseInt(row.dataset.particles)
    }));
    
        const shieldBaseInput = document.getElementById('editShieldBaseColor').value;
    const shieldBaseColor = shieldBaseInput === "" ? null : parseInt(shieldBaseInput);
    
    const bannerPatterns = Array.from(document.querySelectorAll('.banner-pattern-row')).map(row => ({
        Pattern: row.dataset.pattern,
        Color: parseInt(row.dataset.color)
    }));

    
        const stewEffectsPayload = Array.from(document.querySelectorAll('.stew-effect-row')).map(row => ({
        effect: parseInt(row.dataset.effectId),
        duration: parseInt(row.dataset.duration)
    }));
    
        const spawnerPayload = {
        hasData: document.getElementById('editSpawnerMobId').value.trim() !== '',
        entityId: document.getElementById('editSpawnerMobId').value.trim(),
        spawnCount: parseInt(document.getElementById('editSpawnerCount').value),
        spawnRange: parseInt(document.getElementById('editSpawnerRange').value),
        minDelay: parseInt(document.getElementById('editSpawnerMin').value),
        maxDelay: parseInt(document.getElementById('editSpawnerMax').value),
        maxNearby: parseInt(document.getElementById('editSpawnerNearby').value),
        playerRange: parseInt(document.getElementById('editSpawnerPlayerRange').value)
    };
    
    const instrumentTag = document.getElementById('editInstrumentTag').value.trim();

    
    let entityVariant = null;
    const variantSelectVal = document.getElementById('editEntityVariant').value;
    if (variantSelectVal === 'custom') {
        const customVal = parseInt(document.getElementById('editEntityVariantCustom').value);
        if (!isNaN(customVal)) entityVariant = customVal;
    } else if (variantSelectVal !== "") {
        entityVariant = parseInt(variantSelectVal);
    }
    
    const fireworksFlight = document.getElementById('editFireworkFlight').value;
    
    const fireworkExplosions = Array.from(document.querySelectorAll('.firework-explosion-row')).map(row => ({
        FireworkType: parseInt(row.dataset.shape),
        FireworkTrail: parseInt(row.dataset.trail),
        FireworkFlicker: parseInt(row.dataset.flicker),
        FireworkColor: [parseInt(row.dataset.color)],
        FireworkFade: [parseInt(row.dataset.fade)]
    }));
    
    let fireworksPayload = null;
    if (finalId.includes('fireworks') || finalId.includes('firework_star')) {
        if (fireworksFlight !== '' || fireworkExplosions.length > 0) {
            fireworksPayload = {
                Flight: fireworksFlight !== '' ? parseInt(fireworksFlight) : 0,
                Explosions: fireworkExplosions
            };
        }
    }
    
    const bookTitle = document.getElementById('editBookTitle').value.trim();
    const bookAuthor = document.getElementById('editBookAuthor').value.trim();
    
    const rawPagesText = document.getElementById('editBookPages').value;
    
    // Split the text block by the delimiter and clean up whitespace
    let bookPages = [];
    if (rawPagesText.trim() !== '') {
        bookPages = rawPagesText.split(/^\s*---\s*$/m).map(page => page.trim());
    }
    
    
        const isContainer = document.getElementById('tabContainerBtn').style.display !== 'none';
    const isNestedActive = document.getElementById('containerNestedView') && document.getElementById('containerNestedView').style.display !== 'none';
    const isLootActive = document.getElementById('containerLootView') && document.getElementById('containerLootView').style.display !== 'none';
    
    const nestedItemsPayload = (isContainer && isNestedActive) ? window.activeNestedItems : null;
    
        let lootPayload = null;
    if (isContainer && isLootActive) {
        lootPayload = {
            table: document.getElementById('editLootTable').value.trim(),
            seed: document.getElementById('editLootSeed').value.trim()
        };
    }
    
    const mapPayload = {
        hasData: document.getElementById('editMapUuid').value.trim() !== '',
        uuid: document.getElementById('editMapUuid').value.trim(),
        index: document.getElementById('editMapIndex').value.trim(),
        scaling: document.getElementById('editMapScaling').checked,
        target: document.getElementById('editMapTarget').value.trim()
    };
    
    // 1. Send the edit command through the firewall to the Worker

    window.worker.postMessage({
        type: 'UPDATE_ITEM',
        payload: {

            playerId,
            slot,
            newId: finalId,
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
            fireworksPayload,
            instrumentTag,
            customPotionEffects,
            bannerPatterns,
shieldBaseColor,
            nestedItemsPayload,
lootPayload,
            entityVariant,
            newRepairCost,
stewEffectsPayload,
spawnerPayload,
mapPayload
        }
    });
    
    
    
    
    closeItemModal();
    
    // 2. Optimistically update the UI cache
    const nbt = window.cachedPlayers[playerIndex].data;
    let targetList = nbt[containerType];
    if (!targetList && nbt.data) targetList = nbt.data[containerType];
    if (!targetList && nbt.value) targetList = nbt.value[containerType];
    
    if (!targetList) {
        targetList = containerType === 'Inventory' ? [] : (containerType === 'Armor' ? [{}, {}, {}, {}] : [{}]);
        if (nbt.data) nbt.data[containerType] = targetList;
        else nbt[containerType] = targetList;
    }
    
    // Helper to safely apply tags to the local UI cache
    const applyTagsToCache = (item) => {
        if (!item.tag) item.tag = {};
        
        // Display tags
        if (newCustomName !== "" || (newLore && newLore.length > 0)) {
            if (!item.tag.display) item.tag.display = {};
            if (newCustomName !== "") item.tag.display.Name = newCustomName;
            else if (item.tag.display.Name) delete item.tag.display.Name;
            
            if (newLore && newLore.length > 0) item.tag.display.Lore = newLore;
            else if (item.tag.display.Lore) delete item.tag.display.Lore;
        } else if (item.tag.display) {
            delete item.tag.display.Name;
            delete item.tag.display.Lore;
        }
        
        // Enchants
        if (newEnchants.length > 0) item.tag.ench = newEnchants;
        else if (item.tag.ench) delete item.tag.ench;
        
        // Rules Module
        if (ruleUnbreakable) item.tag.Unbreakable = 1;
        else if (item.tag.Unbreakable) delete item.tag.Unbreakable;
        
        if (ruleKeepOnDeath) item.tag['minecraft:keep_on_death'] = {};
        else if (item.tag['minecraft:keep_on_death']) delete item.tag['minecraft:keep_on_death'];
        
        if (ruleItemLock !== 'none') item.tag['minecraft:item_lock'] = { mode: ruleItemLock };
        else if (item.tag['minecraft:item_lock']) delete item.tag['minecraft:item_lock'];
        
        // Armor/Gear Module
        if (trimPattern || trimMaterial) {
            item.tag.Trim = {};
            const finalPat = trimPattern.includes(':') ? trimPattern : `minecraft:${trimPattern}`;
            const finalMat = trimMaterial.includes(':') ? trimMaterial : `minecraft:${trimMaterial}`;
            
            if (trimPattern) item.tag.Trim.Pattern = finalPat;
            if (trimMaterial) item.tag.Trim.Material = finalMat;
        } else if (item.tag.Trim) {
            delete item.tag.Trim;
        }
        
        
        if (customColorInt !== null) item.tag.customColor = customColorInt;
        else if (item.tag.customColor !== undefined) delete item.tag.customColor;
        
        // Blocks Module
        if (newCanPlaceOn.length > 0) item.tag.CanPlaceOn = newCanPlaceOn;
        else if (item.tag.CanPlaceOn) delete item.tag.CanPlaceOn;
        
        if (newCanDestroy.length > 0) item.tag.CanDestroy = newCanDestroy;
        else if (item.tag.CanDestroy) delete item.tag.CanDestroy;
        
        // Signs Module
        if (signFrontText || signBackText) {
            if (!item.tag.BlockEntityTag) item.tag.BlockEntityTag = {};
            
            if (signFrontText) {
                if (!item.tag.BlockEntityTag.FrontText) item.tag.BlockEntityTag.FrontText = {};
                item.tag.BlockEntityTag.FrontText.Text = signFrontText;
            } else if (item.tag.BlockEntityTag.FrontText) delete item.tag.BlockEntityTag.FrontText;
            
            if (signBackText) {
                if (!item.tag.BlockEntityTag.BackText) item.tag.BlockEntityTag.BackText = {};
                item.tag.BlockEntityTag.BackText.Text = signBackText;
            } else if (item.tag.BlockEntityTag.BackText) delete item.tag.BlockEntityTag.BackText;
        } else if (item.tag.BlockEntityTag) {
            delete item.tag.BlockEntityTag.FrontText;
            delete item.tag.BlockEntityTag.BackText;
            // Only delete BlockEntityTag entirely if it has no other custom data
            if (Object.keys(item.tag.BlockEntityTag).length === 0) delete item.tag.BlockEntityTag;
        }
        
        // Potions Module
        if (item.tag.custom_potion_effects !== "") item.tag.custom_potion_effects = customPotionEffects;
        
        // Stew Module
        if (stewEffectsPayload.length > 0) item.tag.effects = stewEffectsPayload;
        else if (item.tag.effects) delete item.tag.effects;
        
        // Spawner Module
        if (spawnerPayload.hasData) {
            if (!item.tag.BlockEntityTag) item.tag.BlockEntityTag = {};
            item.tag.BlockEntityTag.EntityIdentifier = spawnerPayload.entityId;
            if (!isNaN(spawnerPayload.spawnCount)) item.tag.BlockEntityTag.SpawnCount = spawnerPayload.spawnCount;
            if (!isNaN(spawnerPayload.spawnRange)) item.tag.BlockEntityTag.SpawnRange = spawnerPayload.spawnRange;
            if (!isNaN(spawnerPayload.minDelay)) item.tag.BlockEntityTag.MinSpawnDelay = spawnerPayload.minDelay;
            if (!isNaN(spawnerPayload.maxDelay)) item.tag.BlockEntityTag.MaxSpawnDelay = spawnerPayload.maxDelay;
            if (!isNaN(spawnerPayload.maxNearby)) item.tag.BlockEntityTag.MaxNearbyEntities = spawnerPayload.maxNearby;
            if (!isNaN(spawnerPayload.playerRange)) item.tag.BlockEntityTag.RequiredPlayerRange = spawnerPayload.playerRange;
        } else if (item.tag.BlockEntityTag && item.tag.BlockEntityTag.EntityIdentifier) {
            delete item.tag.BlockEntityTag.EntityIdentifier;
            delete item.tag.BlockEntityTag.SpawnCount;
            delete item.tag.BlockEntityTag.SpawnRange;
            delete item.tag.BlockEntityTag.MinSpawnDelay;
            delete item.tag.BlockEntityTag.MaxSpawnDelay;
            delete item.tag.BlockEntityTag.MaxNearbyEntities;
            delete item.tag.BlockEntityTag.RequiredPlayerRange;
        }
        
        // Fireworks Module
        if (fireworksPayload) item.tag.Fireworks = fireworksPayload;
        else if (item.tag.Fireworks) delete item.tag.Fireworks;
        
        // Instrument Module
        if (instrumentTag !== "") item.tag.instrument = instrumentTag;
        else if (item.tag.instrument) delete item.tag.instrument;
        
        // Entity Variant Module
        if (entityVariant !== null) item.tag.Variant = entityVariant;
        else if (item.tag.Variant !== undefined) delete item.tag.Variant;
        
        // Banners & Shields Module
        if (shieldBaseColor !== null) item.tag.Base = shieldBaseColor;
        else if (item.tag.Base !== undefined) delete item.tag.Base;
        
        if (bannerPatterns.length > 0) item.tag.Patterns = bannerPatterns;
        else if (item.tag.Patterns) delete item.tag.Patterns;

        // Mini-Grid Cache Update
        if (nestedItemsPayload) {
            const isBundle = finalId.includes('bundle');
            item.tag.Items = nestedItemsPayload.map(n => {
                const cacheItem = {
                    Name: n.Name,
                    Count: n.Count,
                    Damage: n.Damage
                };
                
                if (!isBundle) cacheItem.Slot = n.Slot;
                
                // Immediately persist inline tags (Enchants, Names) to the optimistic cache
                if (n.tag) cacheItem.tag = JSON.parse(JSON.stringify(n.tag));
                
                return cacheItem;
            });
        }
        
        // Loot Table Cache Update
        if (lootPayload && (lootPayload.table !== '' || lootPayload.seed !== '')) {
            if (!item.tag.BlockEntityTag) item.tag.BlockEntityTag = {};
            
            if (lootPayload.table !== '') item.tag.BlockEntityTag.LootTable = lootPayload.table;
            else delete item.tag.BlockEntityTag.LootTable;
            
            if (lootPayload.seed !== '') item.tag.BlockEntityTag.LootTableSeed = parseInt(lootPayload.seed);
            else delete item.tag.BlockEntityTag.LootTableSeed;
            
        } else if (item.tag.BlockEntityTag) {
            delete item.tag.BlockEntityTag.LootTable;
            delete item.tag.BlockEntityTag.LootTableSeed;
            if (Object.keys(item.tag.BlockEntityTag).length === 0) delete item.tag.BlockEntityTag;
        }
        
        // Map Cache Update
        if (mapPayload.hasData) {
            item.tag.map_uuid = mapPayload.uuid;
            if (mapPayload.index !== '') item.tag.map_name_index = parseInt(mapPayload.index); else delete item.tag.map_name_index;
            if (mapPayload.scaling) item.tag.map_is_scaling = 1; else delete item.tag.map_is_scaling;
            if (mapPayload.target) item.tag.map_display_custom_name = mapPayload.target; else delete item.tag.map_display_custom_name;
        } else {
            delete item.tag.map_uuid;
            delete item.tag.map_name_index;
            delete item.tag.map_is_scaling;
            delete item.tag.map_display_custom_name;
        }

        
        // Books Module
        if (bookTitle !== "") item.tag.title = bookTitle;
        else if (item.tag.title) delete item.tag.title;
        
        if (bookAuthor !== "") item.tag.author = bookAuthor;
        else if (item.tag.author) delete item.tag.author;
        
        if (bookPages.length > 0) item.tag.pages = bookPages;
        else if (item.tag.pages) delete item.tag.pages;
        
        
        
        
        // Repair Cost Module
        if (newRepairCost !== "") {
            const numCast = Number(newRepairCost);
            item.tag.RepairCost = isNaN(numCast) ? newRepairCost : numCast;
        } else if (item.tag.RepairCost !== undefined) {
            delete item.tag.RepairCost;
        }

        // Clean up empty tag bucket
        if (Object.keys(item.tag).length === 0) delete item.tag;
    };

    
    
    if (containerType === 'Inventory') {
        let existingItem = targetList.find(item => (item.Slot && item.Slot.valueOf ? item.Slot.valueOf() : item.Slot) === slot);
        if (finalId === '') {
            const idx = targetList.indexOf(existingItem);
            if (idx > -1) targetList.splice(idx, 1);
        } else if (existingItem) {
            existingItem.Name = finalId;
            existingItem.Count = newCount;
            existingItem.Damage = newDamage;
            applyTagsToCache(existingItem);
        } else {
            const newItem = { Slot: slot, Name: finalId, Count: newCount, Damage: newDamage };
            applyTagsToCache(newItem);
            targetList.push(newItem);
        }
    } else {
        if (finalId === '') {
            targetList[slot] = { Name: "", Count: 0, Damage: 0 };
        } else {
            if (!targetList[slot]) targetList[slot] = {};
            targetList[slot].Name = finalId;
            targetList[slot].Count = newCount;
            targetList[slot].Damage = newDamage;
            applyTagsToCache(targetList[slot]);
        }
    }
    
    renderSelectedPlayer();
}



// --- 7. EXPORT ENGINE ---
document.getElementById('exportPatchBtn').addEventListener('click', () => {
    printLog('Initiating hybrid export sequence...', 'warn');
    document.getElementById('exportPatchBtn').disabled = true; // Prevent double clicks
    window.worker.postMessage({ type: 'EXPORT_WORLD' });
});
// --- 8. ENCHANTMENTS DICTIONARY & UI ---
const BEDROCK_ENCHANTS = {
    0: "Protection",
    1: "Fire Protection",
    2: "Feather Falling",
    3: "Blast Protection",
    4: "Projectile Protection",
    5: "Thorns",
    6: "Respiration",
    7: "Depth Strider",
    8: "Aqua Affinity",
    9: "Sharpness",
    10: "Smite",
    11: "Bane of Arthropods",
    12: "Knockback",
    13: "Fire Aspect",
    14: "Looting",
    15: "Efficiency",
    16: "Silk Touch",
    17: "Unbreaking",
    18: "Fortune",
    19: "Power",
    20: "Punch",
    21: "Flame",
    22: "Infinity",
    25: "Frost Walker",
    26: "Mending",
    27: "Curse of Binding",
    28: "Curse of Vanishing",
    29: "Impaling",
    30: "Riptide",
    31: "Loyalty",
    32: "Channeling",
    33: "Multishot",
    34: "Piercing",
    35: "Quick Charge",
    36: "Soul Speed",
    37: "Swift Sneak"
};

const LEGIT_MAX = {
    0: 4,
    1: 4,
    2: 4,
    3: 4,
    4: 4,
    5: 3,
    6: 3,
    7: 3,
    8: 1,
    9: 5,
    10: 5,
    11: 5,
    12: 2,
    13: 2,
    14: 3,
    15: 5,
    16: 1,
    17: 3,
    18: 3,
    19: 5,
    20: 2,
    21: 1,
    22: 1,
    25: 2,
    26: 1,
    27: 1,
    28: 1,
    29: 5,
    30: 3,
    31: 3,
    32: 1,
    33: 1,
    34: 4,
    35: 3,
    36: 3,
    37: 3
};

const ENCHANT_PROFILES = {
    'sword': [9, 13, 14, 17, 26], // Sharpness, Fire Aspect, Looting, Unbreaking, Mending
    'tools_fortune': [15, 17, 18, 26], // Efficiency, Unbreaking, Fortune, Mending
    'tools_silk': [15, 17, 16, 26],
    'bow': [19, 20, 21, 22, 17, 26], // Power, Punch, Flame, Infinity, Unbreaking, Mending
    'trident': [29, 31, 32, 17, 26], // Impaling, Loyalty, Channeling
    'helmet': [0, 6, 8, 17, 26], // Protection, Respiration, Aqua Affinity
    'chestplate': [0, 17, 26],
    'leggings': [0, 37, 17, 26], // Swift Sneak
    'boots': [0, 2, 7, 36, 17, 26], // Feather Falling, Depth Strider, Soul Speed
    'elytra': [17, 26]
};

function populateEnchantDropdown() {
    const select = document.getElementById('enchSelect');
    const nestedSelect = document.getElementById('nestedEnchSelect');
    if (select.options.length > 0) return;
    for (const [id, name] of Object.entries(BEDROCK_ENCHANTS)) {
        select.innerHTML += `<option value="${id}">${name} (${id})</option>`;
        if (nestedSelect) nestedSelect.innerHTML += `<option value="${id}">${name} (${id})</option>`;
    }
}


function addSelectedEnchant() {
    const id = document.getElementById('enchSelect').value;
    const lvl = document.getElementById('enchLevel').value;
    addEnchantToList(parseInt(id), parseInt(lvl));
}

function addEnchantToList(id, lvl) {
    const list = document.getElementById('enchantmentsList');
    // Prevent duplicates: remove the old tag if it exists so we can overwrite it safely
    const existing = list.querySelector(`.ench-row[data-id="${id}"]`);
    if (existing) existing.remove();
    
    const row = document.createElement('div');
    row.className = 'ench-row';
    row.dataset.id = id;
    row.dataset.lvl = lvl;
    row.style.cssText = 'display: flex; justify-content: space-between; align-items: center; background: var(--mc-ui-black); padding: 4px 8px; border: 1px solid var(--mc-ui-border-dark);';
    
    const eName = BEDROCK_ENCHANTS[id] || `Unknown (${id})`;
    row.innerHTML = `
        <span style="color: var(--mc-green); font-size: 0.8rem;">${eName} ${lvl}</span>
        <button class="secondary-btn" style="padding: 2px 6px; font-size: 0.7rem; color: #ff5555;" onclick="this.parentElement.remove()">X</button>
    `;
    list.appendChild(row);
}

function applySmartEnchant() {
    let profile = document.getElementById('enchProfile').value;
    const powerStr = document.getElementById('enchPower').value;
    const itemId = document.getElementById('editItemId').value.toLowerCase();
    
    if (profile === 'auto') {
        if (itemId.includes('helmet')) profile = 'helmet';
        else if (itemId.includes('chestplate')) profile = 'chestplate';
        else if (itemId.includes('leggings')) profile = 'leggings';
        else if (itemId.includes('boots')) profile = 'boots';
        else if (itemId.includes('pickaxe') || itemId.includes('axe') || itemId.includes('shovel') || itemId.includes('hoe')) profile = 'tools_fortune';
        else if (itemId.includes('bow')) profile = 'bow';
        else if (itemId.includes('trident')) profile = 'trident';
        else if (itemId.includes('elytra')) profile = 'elytra';
        else profile = 'sword'; // Treat unknown items (sticks, dirt, etc) as weapons
    }
    
    const enchants = ENCHANT_PROFILES[profile];
    if (!enchants) return;
    
    enchants.forEach(id => {
        let lvl = 1;
        if (powerStr === 'legit') lvl = LEGIT_MAX[id] || 1;
        else lvl = parseInt(powerStr);
        addEnchantToList(id, lvl);
    });
}

// --- 9. BLOCKS MODULE (ADVENTURE RULES) ---
function addBlockRule(type, blockId = null) {
    let inputId = blockId;
    if (!inputId) {
        const inputEl = document.getElementById(`add${type}BlockId`);
        inputId = inputEl.value.trim().toLowerCase();
        inputEl.value = '';
    }
    if (!inputId) return;
    
    // THE UNBREAKABLE RULE: Enforce strict minecraft: namespace prefix
    if (!inputId.startsWith('minecraft:')) {
        inputId = 'minecraft:' + inputId;
    }
    
    const list = document.getElementById(`can${type}List`);
    
    // Prevent duplicates in the UI list
    if (list.querySelector(`[data-id="${inputId}"]`)) return;
    
    const row = document.createElement('div');
    row.className = `block-rule-${type.toLowerCase()}`;
    row.dataset.id = inputId;
    row.style.cssText = 'display: flex; justify-content: space-between; align-items: center; background: var(--mc-ui-black); padding: 4px 8px; border: 1px solid var(--mc-ui-border-dark);';
    
    row.innerHTML = `
        <span style="color: var(--mc-ui-border-light); font-size: 0.8rem;">${inputId}</span>
        <button class="secondary-btn" style="padding: 2px 6px; font-size: 0.7rem; color: #ff5555;" onclick="this.parentElement.remove()">X</button>
    `;
    list.appendChild(row);
}

// --- POTIONS MODULE HELPER ---
function addPotionEffect(id, amp, durationTicks, showParticles) {
    const list = document.getElementById('potionEffectsList');
    if (list.querySelector(`[data-effect-id="${id}"]`)) return;
    
    const row = document.createElement('div');
    row.className = `potion-effect-row`;
    row.dataset.effectId = id;
    row.dataset.amp = amp;
    row.dataset.duration = durationTicks;
    row.dataset.particles = showParticles ? "1" : "0";
    
    row.style.cssText = 'display: flex; justify-content: space-between; align-items: center; background: var(--mc-ui-black); padding: 4px 8px; border: 1px solid var(--mc-ui-border-dark);';
    
    const secStr = Math.floor(durationTicks / 20) + "s";
    const partStr = showParticles ? "✨" : "🚫";
    
    row.innerHTML = `
        <span style="color: var(--mc-ui-border-light); font-size: 0.7rem;">ID: ${id} | Lvl: ${amp+1} | ${secStr} ${partStr}</span>
        <button class="secondary-btn" style="padding: 2px 6px; font-size: 0.7rem; color: #ff5555;" onclick="this.parentElement.remove()">X</button>
    `;
    list.appendChild(row);
}

function addPotionEffectFromUI() {
    const id = parseInt(document.getElementById('addPotionId').value);
    const amp = parseInt(document.getElementById('addPotionAmp').value) || 0;
    let dur = parseInt(document.getElementById('addPotionDuration').value) || 1;
    const unit = document.getElementById('addPotionUnit').value;
    const particles = document.getElementById('addPotionParticles').checked;
    
    if (isNaN(id)) return;
    if (unit === 'seconds') dur = dur * 20; // Convert to ticks
    
    addPotionEffect(id, amp, dur, particles);
    
    document.getElementById('addPotionId').value = '';
    document.getElementById('addPotionAmp').value = '';
    document.getElementById('addPotionDuration').value = '';
}

function applyPotionCombo(combo) {
    document.getElementById('potionEffectsList').innerHTML = '';
    if (combo === 'clear') return;
    
    if (combo === 'godmode') {
        addPotionEffect(21, 250, 2000000, false); // Health Boost
        addPotionEffect(10, 250, 2000000, false); // Regen
        addPotionEffect(11, 250, 2000000, false); // Resistance
    } else if (combo === 'ninja') {
        addPotionEffect(1, 4, 12000, false); // Speed 5
        addPotionEffect(8, 4, 12000, false); // Jump 5
        addPotionEffect(14, 0, 12000, false); // Invis
    } else if (combo === 'doom') {
        addPotionEffect(20, 250, 1200, true); // Wither max
        addPotionEffect(2, 10, 1200, true); // Slowness
        addPotionEffect(15, 0, 1200, true); // Blindness
    } else if (combo === 'icarus') {
        addPotionEffect(24, 4, 1200, true); // Levitation
    }
}

// --- STEW MODULE HELPER ---
const STEW_NAMES = {
    16: "Night Vision", 8: "Jump Boost", 19: "Poison", 20: "Wither",
    15: "Blindness", 10: "Regeneration", 12: "Fire Resistance", 23: "Saturation", 5: "Strength"
};

function addStewEffect(id, durationTicks) {
    const list = document.getElementById('stewEffectsList');
    if (list.querySelector(`[data-effect-id="${id}"]`)) return;
    
    const row = document.createElement('div');
    row.className = `stew-effect-row`;
    row.dataset.effectId = id;
    row.dataset.duration = durationTicks;
    
    row.style.cssText = 'display: flex; justify-content: space-between; align-items: center; background: var(--mc-ui-black); padding: 4px 8px; border: 1px solid var(--mc-ui-border-dark);';
    
    const nameStr = STEW_NAMES[id] || `Unknown ID (${id})`;
    const secStr = (durationTicks / 20).toFixed(1) + "s";
    row.innerHTML = `
        <span style="color: var(--mc-ui-border-light); font-size: 0.7rem;">${nameStr} | ${durationTicks} ticks (${secStr})</span>
        <button class="secondary-btn" style="padding: 2px 6px; font-size: 0.7rem; color: #ff5555;" onclick="this.parentElement.remove()">X</button>
    `;
    list.appendChild(row);
}

function addStewEffectFromUI() {
    const id = parseInt(document.getElementById('addStewId').value);
    const dur = parseInt(document.getElementById('addStewDuration').value);
    if (isNaN(id) || isNaN(dur)) return;
    
    addStewEffect(id, dur);
    
    // Only clear the duration input; leave the OreUI dropdown untouched!
    document.getElementById('addStewDuration').value = '';
}

// --- BANNERS MODULE HELPER ---
const BANNER_PATTERNS = {
    'b': 'Base',
    'bs': 'Bottom Stripe',
    'ts': 'Top Stripe',
    'ls': 'Left Stripe',
    'rs': 'Right Stripe',
    'cs': 'Center Stripe',
    'ms': 'Middle Stripe',
    'drs': 'Down Right Stripe',
    'dls': 'Down Left Stripe',
    'ss': 'Small Stripes',
    'cr': 'Diagonal Cross',
    'sc': 'Square Cross',
    'ld': 'Left Diagonal',
    'ru': 'Right Upside-down',
    'lu': 'Left Upside-down',
    'rd': 'Right Diagonal',
    'vh': 'Vertical Half',
    'vhr': 'Vertical Half (Right)',
    'hh': 'Horizontal Half',
    'hhb': 'Horizontal Half (Bottom)',
    'bl': 'Bottom Left Corner',
    'br': 'Bottom Right Corner',
    'tl': 'Top Left Corner',
    'tr': 'Top Right Corner',
    'bt': 'Bottom Triangle',
    'tt': 'Top Triangle',
    'bts': 'Bottom Triangles',
    'tts': 'Top Triangles',
    'mc': 'Middle Circle',
    'mr': 'Middle Rhombus',
    'bo': 'Border',
    'cbo': 'Curly Border',
    'bri': 'Brick',
    'gra': 'Gradient',
    'gru': 'Base Gradient',
    'cre': 'Creeper',
    'sku': 'Skull',
    'flo': 'Flower',
    'moj': 'Thing (Mojang)',
    'glb': 'Globe',
    'pig': 'Piglin'
};

const BANNER_COLORS = {
    0: 'Black',
    1: 'Red',
    2: 'Green',
    3: 'Brown',
    4: 'Blue',
    5: 'Purple',
    6: 'Cyan',
    7: 'Light Gray',
    8: 'Gray',
    9: 'Pink',
    10: 'Lime',
    11: 'Yellow',
    12: 'Light Blue',
    13: 'Magenta',
    14: 'Orange',
    15: 'White'
};

const MC_HEX_COLORS = {
    0: '#1d1d21',
    1: '#b02e26',
    2: '#5e7c16',
    3: '#835432',
    4: '#3c44aa',
    5: '#8932b8',
    6: '#169c9c',
    7: '#9d9d97',
    8: '#474f52',
    9: '#f38baa',
    10: '#80c71f',
    11: '#fed83d',
    12: '#3ab3da',
    13: '#c74ebd',
    14: '#f9801d',
    15: '#f9fffe'
};

const PATTERN_FILES = {
    'b': 'base',
    'bs': 'stripe_bottom',
    'ts': 'stripe_top',
    'ls': 'stripe_left',
    'rs': 'stripe_right',
    'cs': 'stripe_center',
    'ms': 'stripe_middle',
    'drs': 'stripe_downright',
    'dls': 'stripe_downleft',
    'ss': 'small_stripes',
    'cr': 'cross',
    'sc': 'square_cross',
    'ld': 'diagonal_left',
    'ru': 'half_vertical_right',
    'lu': 'half_vertical',
    'rd': 'diagonal_right',
    'vh': 'half_horizontal',
    'vhr': 'half_horizontal_bottom',
    'hh': 'half_horizontal',
    'hhb': 'half_horizontal_bottom',
    'bl': 'square_bottom_left',
    'br': 'square_bottom_right',
    'tl': 'square_top_left',
    'tr': 'square_top_right',
    'bt': 'triangle_bottom',
    'tt': 'triangle_top',
    'bts': 'triangles_bottom',
    'tts': 'triangles_top',
    'mc': 'circle',
    'mr': 'rhombus',
    'bo': 'border',
    'cbo': 'curly_border',
    'bri': 'bricks',
    'gra': 'gradient',
    'gru': 'gradient_up',
    'cre': 'creeper',
    'sku': 'skull',
    'flo': 'flower',
    'moj': 'mojang',
    'glb': 'globe',
    'pig': 'piglin'
};

function updateBannerPreview() {
    const container = document.getElementById('bannerPreviewContainer');
    if (!container) return;
    
    let baseColorHex = '#f9fffe'; // Default white
    
    // 1. Check if the user explicitly set a Shield Base Color
    const explicitBase = document.getElementById('editShieldBaseColor').value;
    if (explicitBase !== "") {
        baseColorHex = MC_HEX_COLORS[parseInt(explicitBase)] || baseColorHex;
    } else {
        // 2. Otherwise auto-detect the base background color from the item namespace (Banners)
        const itemId = document.getElementById('editItemId').value.toLowerCase();
        for (const [code, name] of Object.entries(BANNER_COLORS)) {
            if (itemId.includes(name.toLowerCase().replace(' ', '_'))) {
                baseColorHex = MC_HEX_COLORS[code];
                break;
            }
        }
    }

    
    // Reset canvas with the base dye color
    container.innerHTML = `<div style="width: 100%; height: 100%; background-color: ${baseColorHex};"></div>`;
    
    // Stack the masks directly from the asset server
    const rows = document.querySelectorAll('.banner-pattern-row');
    rows.forEach(row => {
        const pCode = row.dataset.pattern;
        const cCode = row.dataset.color;
        const hex = MC_HEX_COLORS[cCode] || '#ffffff';
        const fileName = PATTERN_FILES[pCode];
        
        if (fileName) {
            const layer = document.createElement('div');
            // Scale the 64x64 asset by 4x (256px) and offset to UV X:22, Y:2 (-88px, -8px)
            layer.style.cssText = `
                position: absolute; top: 0; left: 0; width: 100%; height: 100%;
                background-color: ${hex};
                image-rendering: pixelated;
                -webkit-mask-image: url('https://assets.mcasset.cloud/1.20.4/assets/minecraft/textures/entity/banner/${fileName}.png');
                -webkit-mask-size: 256px 256px;
                -webkit-mask-position: -88px -8px;
                mask-image: url('https://assets.mcasset.cloud/1.20.4/assets/minecraft/textures/entity/banner/${fileName}.png');
                mask-size: 256px 256px;
                mask-position: -88px -8px;
            `;
            container.appendChild(layer);
        }
        
    });
}

function addBannerPattern(patternCode, colorCode) {
    const list = document.getElementById('bannerPatternsList');
    const row = document.createElement('div');
    row.className = `banner-pattern-row`;
    row.dataset.pattern = patternCode;
    row.dataset.color = colorCode;
    
    row.style.cssText = 'display: flex; justify-content: space-between; align-items: center; background: var(--mc-ui-black); padding: 4px 8px; border: 1px solid var(--mc-ui-border-dark);';
    
    const pName = BANNER_PATTERNS[patternCode] || patternCode;
    const cName = BANNER_COLORS[colorCode] || `Color ${colorCode}`;
    
    // Wire the delete button to trigger a live canvas redraw
    row.innerHTML = `
        <span style="color: var(--mc-ui-border-light); font-size: 0.7rem;">${cName} ${pName}</span>
        <button class="secondary-btn" style="padding: 2px 6px; font-size: 0.7rem; color: #ff5555;" onclick="this.parentElement.remove(); updateBannerPreview();">X</button>
    `;
    list.appendChild(row);
    updateBannerPreview();
}

function addBannerPatternFromUI() {
    const pattern = document.getElementById('addBannerPatternSelect').value;
    const color = document.getElementById('addBannerColorSelect').value;
    addBannerPattern(pattern, parseInt(color));
}

// --- FIREWORKS MODULE HELPER ---
const FIREWORK_SHAPES = { 0: 'Small Ball', 1: 'Large Ball', 2: 'Star Shaped', 3: 'Creeper', 4: 'Burst' };

function hexToDyeId(hex) {
    // Bedrock Fireworks strictly use Dye IDs (0-15). This calculates Euclidean distance to snap custom hex to the closest Dye ID.
    const r = parseInt(hex.slice(1, 3), 16),
        g = parseInt(hex.slice(3, 5), 16),
        b = parseInt(hex.slice(5, 7), 16);
    let closestId = 15,
        minDist = Infinity;
    for (const [id, color] of Object.entries(MC_HEX_COLORS)) {
        const cr = parseInt(color.slice(1, 3), 16),
            cg = parseInt(color.slice(3, 5), 16),
            cb = parseInt(color.slice(5, 7), 16);
        const dist = Math.pow(r - cr, 2) + Math.pow(g - cg, 2) + Math.pow(b - cb, 2);
        if (dist < minDist) { minDist = dist;
            closestId = parseInt(id); }
    }
    return closestId;
}

function addFireworkExplosion(shape, trail, flicker, colorId, fadeId) {
    const list = document.getElementById('fireworkExplosionsList');
    const row = document.createElement('div');
    row.className = `firework-explosion-row`;
    row.dataset.shape = shape;
    row.dataset.trail = trail;
    row.dataset.flicker = flicker;
    row.dataset.color = colorId;
    row.dataset.fade = fadeId;
    
    row.style.cssText = 'display: flex; justify-content: space-between; align-items: center; background: var(--mc-ui-black); padding: 4px 8px; border: 1px solid var(--mc-ui-border-dark);';
    
    const shapeName = FIREWORK_SHAPES[shape] || 'Unknown';
    const cHex = MC_HEX_COLORS[colorId] || '#ffffff';
    const fHex = MC_HEX_COLORS[fadeId] || '#000000';
    
    row.innerHTML = `
        <div style="display: flex; align-items: center; gap: 8px;">
            <div style="width: 12px; height: 12px; background: ${cHex}; border: 1px solid #fff;"></div>
            <span style="color: #aaa; font-size: 0.7rem;">&#10132;</span>
            <div style="width: 12px; height: 12px; background: ${fHex}; border: 1px solid #fff;"></div>
            <span style="color: var(--mc-ui-border-light); font-size: 0.7rem;">${shapeName} ${trail ? '(Trail)' : ''} ${flicker ? '(Flicker)' : ''}</span>
        </div>
        <button class="secondary-btn" style="padding: 2px 6px; font-size: 0.7rem; color: #ff5555;" onclick="this.parentElement.remove()">X</button>
    `;
    list.appendChild(row);
}

function addFireworkExplosionFromUI() {
    const shape = document.getElementById('addExplosionShape').value;
    const trail = document.getElementById('addExplosionTrail').checked ? 1 : 0;
    const flicker = document.getElementById('addExplosionFlicker').checked ? 1 : 0;
    const cHex = document.getElementById('addExplosionColor').value;
    const fHex = document.getElementById('addExplosionFade').value;
    
    addFireworkExplosion(shape, trail, flicker, hexToDyeId(cHex), hexToDyeId(fHex));
}





// --- SIGN MODULE HELPER ---
window.activeSignInput = null;

function insertSignChar(char) {
    const el = window.activeSignInput || document.getElementById('editSignFront');
    if (!el) return;
    
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const text = el.value;
    
    el.value = text.substring(0, start) + char + text.substring(end);
    el.selectionStart = el.selectionEnd = start + char.length;
    el.focus();
}

// --- 10. DICTIONARY ENGINE (AUTO-COMPLETE) ---
window.mcDict = [];

// Create the global custom dropdown element
const autocompleteDropdown = document.createElement('div');
autocompleteDropdown.className = 'mc-autocomplete-dropdown';
document.body.appendChild(autocompleteDropdown);

let activeInput = null;

function closeAutocomplete() {
    autocompleteDropdown.style.display = 'none';
    activeInput = null;
}

// Initialize the global filter state once
if (!window.activeAcFilters) {
    window.activeAcFilters = new Set(['block', 'item', 'sound', 'potion', 'bundle', 'fireworks', 'firework_star', 'horn']);
}

function updateAutocomplete(input) {
    const cursorPosition = input.selectionStart;
    const textBeforeCursor = input.value.substring(0, cursorPosition);
    const textAfterCursor = input.value.substring(cursorPosition);
    
    let segmentStart = textBeforeCursor.lastIndexOf(',');
    segmentStart = segmentStart === -1 ? 0 : segmentStart + 1;
    
    const rawSearchSegment = textBeforeCursor.substring(segmentStart);
    const searchVal = rawSearchSegment.trimStart().toLowerCase();
    
    if (!searchVal) {
        closeAutocomplete();
        return;
    }
    
    autocompleteDropdown.innerHTML = '';
    
    // --- 1. BUILD STICKY FILTER HEADER ---
    const filterHeader = document.createElement('div');
    filterHeader.style.cssText = 'display: flex; gap: 4px; padding: 6px; background: #111; border-bottom: 2px solid var(--mc-ui-border-dark); position: sticky; top: 0; z-index: 10; overflow-x: auto; box-shadow: 0 2px 4px rgba(0,0,0,0.5);';
    
    const filterIcons = {
        'block': 'block/grass_block_side.png',
        'item': 'item/iron_sword.png',
        'sound': 'particle/note.png',
        'potion': 'item/potion.png',
        'bundle': 'item/bundle.png',
        'fireworks': 'item/firework_rocket.png',
        'firework_star': 'item/firework_star.png',
        'horn': 'item/goat_horn.png'
    };
    
    
    for (const [meta, url] of Object.entries(filterIcons)) {
        const btn = document.createElement('div');
        const isActive = window.activeAcFilters.has(meta);
        btn.style.cssText = `
            width: 24px; height: 24px; padding: 2px; cursor: pointer; flex-shrink: 0;
            border: 1px solid ${isActive ? 'var(--mc-green)' : '#444'};
            background: ${isActive ? 'rgba(85, 255, 85, 0.2)' : 'transparent'};
            opacity: ${isActive ? '1' : '0.4'};
            border-radius: 2px; transition: all 0.1s;
        `;
        
                const fullUrl = `https://assets.mcasset.cloud/1.20.4/assets/minecraft/textures/${url}`;
        const hasCache = window.localAssetCache.has(fullUrl);
        const memUrl = hasCache ? window.localAssetCache.get(fullUrl) : fullUrl;
        
        if (!hasCache) console.warn(`[UI] CACHE MISS (Filter Icon): ${fullUrl}`);
        
        btn.innerHTML = `<img src="${memUrl}" style="width: 100%; height: 100%; object-fit: contain; image-rendering: pixelated;">`;

        
        btn.onmousedown = (e) => {
            // e.preventDefault() is critical! It stops the text input from losing focus, 
            // ensuring the mobile keyboard stays open and the dropdown doesn't collapse.
            e.preventDefault();
            if (window.activeAcFilters.has(meta)) window.activeAcFilters.delete(meta);
            else window.activeAcFilters.add(meta);
            updateAutocomplete(input); // Trigger a live re-render
        };
        filterHeader.appendChild(btn);
    }
    autocompleteDropdown.appendChild(filterHeader);
    
    // --- 2. FILTER & LIMIT RESULTS ---
    const filteredDict = window.mcDict.filter(id => {
        if (!id.includes(searchVal)) return false;
        const meta = window.mcDictMeta.get(id) || 'item';
        return window.activeAcFilters.has(meta);
    });
    
    // Dynamic Limits: 10 normally, 15 if isolated to a single category
    const limit = window.activeAcFilters.size === 1 ? 25 : 20;
    const matches = filteredDict.slice(0, limit);
    
    if (matches.length === 0) {
        const noRes = document.createElement('div');
        noRes.className = 'mc-autocomplete-item';
        noRes.style.cssText = 'color: #777; text-align: center; pointer-events: none; font-style: italic;';
        noRes.textContent = 'No matching items in active categories';
        autocompleteDropdown.appendChild(noRes);
    }
    
    // --- 3. BUILD UI FOR MATCHES ---
    matches.forEach(match => {
        const item = document.createElement('div');
        item.className = 'mc-autocomplete-item';
        item.style.display = 'flex';
        item.style.alignItems = 'center';
        item.style.gap = '8px';
        
        const icon = window.mcDictMeta.get(match) || '❓';
        
        const meta = window.mcDictMeta.get(match) || 'item';
        const baseUrl = 'https://assets.mcasset.cloud/1.20.4/assets/minecraft/textures';
        
        const regex = new RegExp(`(${searchVal})`, 'gi');
        const highlightedText = match.replace(regex, '<span style="color: var(--mc-green);">$1</span>');
        
        const iconWrapper = document.createElement('div');
        iconWrapper.style.cssText = 'position: relative; width: 20px; height: 20px; flex-shrink: 0;';
        
        if (meta === 'sound') {
            const fullUrl = `${baseUrl}/particle/note.png`;
            const hasCache = window.localAssetCache.has(fullUrl);
            if (!hasCache) console.warn(`[UI] CACHE MISS (Sound): ${fullUrl}`);
            const memUrl = hasCache ? window.localAssetCache.get(fullUrl) : fullUrl;
            iconWrapper.innerHTML = `<img src="${memUrl}" style="width: 100%; height: 100%; object-fit: contain; image-rendering: pixelated;">`;
        } else if (meta === 'horn') {
            const fullUrl = `${baseUrl}/item/goat_horn.png`;
            const hasCache = window.localAssetCache.has(fullUrl);
            if (!hasCache) console.warn(`[UI] CACHE MISS (Horn): ${fullUrl}`);
            const memUrl = hasCache ? window.localAssetCache.get(fullUrl) : fullUrl;
            iconWrapper.innerHTML = `<img src="${memUrl}" style="width: 100%; height: 100%; object-fit: contain; image-rendering: pixelated;">`;
        } else {

            // Route all physical items back into the robust 3D CSS engine!
            // The Service Worker will automatically catch the network requests and serve from cache if available.
            const graphic = generateSlotGraphic(match);
            iconWrapper.appendChild(graphic);
        }
        
        
        
        const textNode = document.createElement('span');
        textNode.innerHTML = highlightedText;
        
        item.appendChild(iconWrapper);
        item.appendChild(textNode);
        
        item.onmousedown = (e) => {
            e.preventDefault();
            
            // Reconstruct the full string, replacing only the specific segment we were typing
            const prefix = textBeforeCursor.substring(0, segmentStart);
            // If there were spaces after the comma, preserve them!
            const leadingSpaces = rawSearchSegment.match(/^\s*/)[0];
            
            input.value = prefix + leadingSpaces + match + textAfterCursor;
            
            // Move cursor directly to the end of the newly inserted word
            const newCursorPos = (prefix + leadingSpaces + match).length;
            input.setSelectionRange(newCursorPos, newCursorPos);
            
            closeAutocomplete();
            if (input.id === 'editItemId') updateDamageUI(match, 0);
        };
        autocompleteDropdown.appendChild(item);
    });
    
    // Position exactly under the active input dynamically
    
    const rect = input.getBoundingClientRect();
    autocompleteDropdown.style.top = `${rect.bottom}px`;
    autocompleteDropdown.style.left = `${rect.left}px`;
    autocompleteDropdown.style.width = `${rect.width}px`;
    autocompleteDropdown.style.display = 'block';
}

// Immediately hide the dropdown if the user scrolls the modal behind it, but allow scrolling the dropdown itself
window.addEventListener('scroll', (e) => {
    if (activeInput && e.target !== autocompleteDropdown) closeAutocomplete();
}, true);

// Global categorization map so the autocomplete knows what icon to show
window.mcDictMeta = new Map();

async function buildDictionary() {
    try {
        printLog('Fetching universal asset dictionaries from Mojang repository...', 'info');
        
        const ids = new Set();
        
        // 1. Fetch Blocks/Items from Lang File
        const javaLangRes = await fetch('https://raw.githubusercontent.com/InventivetalentDev/minecraft-assets/1.20.4/assets/minecraft/lang/en_us.json');
        let javaNameToId = {};
        if (javaLangRes.ok) {
            const javaLang = await javaLangRes.json();
            for (const key in javaLang) {
                if (key.startsWith('item.minecraft.') || key.startsWith('block.minecraft.')) {
                    const id = key.replace('item.minecraft.', '').replace('block.minecraft.', '');
                    javaNameToId[javaLang[key]] = id;
                }
            }
        }

        window.BEDROCK_TO_JAVA_MAP = {
            // Include legacy overrides that might not perfectly match language files
            'bucketaxolotl': 'axolotl_bucket', 'bucketcustomfish': 'tropical_fish_bucket',
            'bucketfish': 'cod_bucket', 'bucketlava': 'lava_bucket',
            'bucketpowdersnow': 'powder_snow_bucket', 'bucketpuffer': 'pufferfish_bucket',
            'bucketsalmon': 'salmon_bucket', 'buckettadpole': 'tadpole_bucket',
            'buckettropical': 'tropical_fish_bucket', 'bucketwater': 'water_bucket',
            'appleenchanted': 'enchanted_golden_apple', 'noteblock': 'note_block',
            'waterlily': 'lily_pad', 'melon_block': 'melon', 'brick_block': 'bricks',
            'snow_layer': 'snow', 'slime': 'slime_block', 'lit_pumpkin': 'jack_o_lantern',
            'mob_spawner': 'spawner', 'portal': 'nether_portal', 'lit_redstone_lamp': 'redstone_lamp',
            'magma': 'magma_block', 'hardened_clay': 'terracotta', 'stained_hardened_clay': 'terracotta',
            'tallgrass': 'grass', 'wooden_door': 'oak_door', 'leaves2': 'leaves', 'log2': 'log'
        };

        const langRes = await fetch('https://raw.githubusercontent.com/Mojang/bedrock-samples/main/resource_pack/texts/en_US.lang');
        if (langRes.ok) {
            const text = await langRes.text();
            const lines = text.split('\n');
            for (const line of lines) {
                if (line.startsWith('potion.') || line.startsWith('splash_potion.') || line.startsWith('lingering_potion.') || line.startsWith('tipped_arrow.')) {
                    const id = 'minecraft:' + line.split('.')[0].toLowerCase().trim();
                    ids.add(id);
                    window.mcDictMeta.set(id, 'potion');
                    continue;
                }
                if (!line.includes('=')) continue;
                const parts = line.split('=');
                const rawKey = parts[0].toLowerCase().trim();
                const displayValue = parts.slice(1).join('=').trim();

                if (rawKey.startsWith('item.') || rawKey.startsWith('tile.') || rawKey.startsWith('block.')) {
                    let cleanKey = rawKey;
                    if (cleanKey.endsWith('.name')) {
                        cleanKey = cleanKey.substring(0, cleanKey.length - 5);
                    }
                    if (cleanKey.startsWith('item.')) cleanKey = cleanKey.substring(5);
                    if (cleanKey.startsWith('tile.')) cleanKey = cleanKey.substring(5);
                    if (cleanKey.startsWith('block.')) cleanKey = cleanKey.substring(6);

                    if (cleanKey.startsWith('minecraft.')) cleanKey = cleanKey.substring(10);

                    const finalId = cleanKey.split('.')[0];
                    if (finalId && /^[a-z0-9_]+$/.test(finalId)) {
                        const fullId = 'minecraft:' + finalId;
                        ids.add(fullId);
                        window.mcDictMeta.set(fullId, rawKey.includes('block') || rawKey.includes('tile') ? 'block' : 'item');

                        // Cross-reference Bedrock display name with Java dictionary to map IDs!
                        if (javaNameToId[displayValue]) {
                            const jId = javaNameToId[displayValue];
                            if (finalId !== jId) {
                                window.BEDROCK_TO_JAVA_MAP[finalId] = jId;
                            }
                        }
                    }
                }
            }
        }
        
        // 2. Fetch Sound Definitions
        const soundRes = await fetch('https://raw.githubusercontent.com/Mojang/bedrock-samples/main/resource_pack/sounds/sound_definitions.json');
        if (soundRes.ok) {
            const soundData = await soundRes.json();
            if (soundData.sound_definitions) {
                for (const soundKey in soundData.sound_definitions) {
                    ids.add(soundKey);
                    window.mcDictMeta.set(soundKey, 'sound');
                }
            }
        }
        
        // --- MANUAL INJECTIONS ---
        // Inject recently added Bundles as Mojang's .lang file keys for them are currently inconsistent
        const bundleColors = ['white', 'light_gray', 'gray', 'black', 'brown', 'red', 'orange', 'yellow', 'lime', 'green', 'cyan', 'light_blue', 'blue', 'purple', 'magenta', 'pink'];
        ids.add('minecraft:bundle');
        window.mcDictMeta.set('minecraft:bundle', 'bundle');
        bundleColors.forEach(c => {
            ids.add(`minecraft:${c}_bundle`);
            window.mcDictMeta.set(`minecraft:${c}_bundle`, 'bundle');
        });
        
        // Inject Fireworks and Instrument Tags for Autocomplete
        ids.add('minecraft:fireworks');
        window.mcDictMeta.set('minecraft:fireworks', 'fireworks');
        ids.add('minecraft:firework_star');
        window.mcDictMeta.set('minecraft:firework_star', 'firework_star');
        
        const hornSounds = ['ponder', 'sing', 'seek', 'feel', 'admire', 'call', 'yearn', 'dream'];
        hornSounds.forEach(h => {
            ids.add(`minecraft:${h}_goat_horn`);
            window.mcDictMeta.set(`minecraft:${h}_goat_horn`, 'horn');
        });
        
        
        window.mcDict = Array.from(ids).sort();
        
        // Hijack the inputs to use our custom dropdown instead of the native OS datalist
        ['editItemId', 'editSpawnerMobId', 'addPlaceBlockId', 'addDestroyBlockId', 'editInstrumentTag', 'quickNestedId'].forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.removeAttribute('list');

                el.addEventListener('input', () => { activeInput = el; updateAutocomplete(el); });
                el.addEventListener('focus', () => { activeInput = el; updateAutocomplete(el); });
                el.addEventListener('blur', closeAutocomplete);
                if (el.id === 'editItemId') {
                    el.addEventListener('input', () => updateDamageUI(el.value, 0));
                }
            }
        });


        
        printLog(`Dictionary loaded: ${window.mcDict.length} official identifiers mapped.`, 'success');
        
    } catch (err) {
        printLog(`Dictionary fetch failed: ${err.message}. Autocomplete disabled.`, 'error');
    }
}

// --- 11. MASTER BOOT SEQUENCE ---
async function runBootSequence() {
    const screen = document.getElementById('oreBootScreen');
    const bar = document.getElementById('bootProgressBar');
    const macroTxt = document.getElementById('bootMacroText');
    const microTxt = document.getElementById('bootMicroText');
    const etaTxt = document.getElementById('bootEtaText');
    
    const sys1 = document.getElementById('sys-step-1');
    const sys2 = document.getElementById('sys-step-2');
    const sys3 = document.getElementById('sys-step-3');
    const sysI1 = document.getElementById('sys-i-1');
    const sysI2 = document.getElementById('sys-i-2');
    const sysI3 = document.getElementById('sys-i-3');
    
    try {
        // Phase 1: Dictionary
        sys1.style.color = '#fff';
        sysI1.innerHTML = '<span class="step-loading">●</span>';
        bar.style.width = "15%";
        await buildDictionary();
        sysI1.innerHTML = '<span style="color: var(--mc-green);">✔</span>';
        
        // Phase 2: WASM
        sys2.style.color = '#fff';
        sysI2.innerHTML = '<span class="step-loading">●</span>';
        bar.style.width = "25%";
        await new Promise(resolve => setTimeout(resolve, 500));
        sysI2.innerHTML = '<span style="color: var(--mc-green);">✔</span>';
        
        // Phase 3: Cache
        macroTxt.textContent = "Building asset cache";
        sys3.style.color = '#fff';
        sysI3.innerHTML = '<span class="step-loading">●</span>';
        
        const metaObject = {};
        window.mcDictMeta.forEach((value, key) => { metaObject[key] = value; });
        metaObject.javaIdMap = window.BEDROCK_TO_JAVA_MAP;
        
        await new Promise((resolve) => {
            let cacheComplete = false;
            let worldComplete = false; // Strictly lock the UI until a world is successfully mounted!
            const startTime = Date.now();
            
            const checkFinalize = () => {
                
                if (cacheComplete && worldComplete) {
                    window.removeEventListener('cache-telemetry', telemetryListener);
                    window.worker.removeEventListener('message', readyListener);
                    
                    bar.style.width = "100%";
                    macroTxt.textContent = "Ready.";
                    etaTxt.textContent = "";
                    
                    setTimeout(() => {
                        screen.style.opacity = '0';
                        setTimeout(() => { screen.style.display = 'none'; }, 500);
                    }, 600);
                    resolve();
                }
            };
            
            const finalizeCache = () => {
                cacheComplete = true;
                sysI3.innerHTML = '<span style="color: var(--mc-green);">✔</span>';
                
                // UX: If the system finishes but the user STILL hasn't uploaded a world, shift to a holding state!
                if (!worldComplete) {
                    macroTxt.innerHTML = 'Awaiting .mcworld / .zip ... <span class="step-loading">⚠️ </span>';
                    
                    
                    
                    
                    macroTxt.style.color = "#ffaa00"; // Amber alert color
                    // microTxt.textContent = "User action required";
                    bar.style.background = "#ffaa00";
                    bar.style.width = "100%";
                    
                    // Trigger the pulsing CSS animation we built earlier on the Mount button
                    document.getElementById('bootMountLabel').style.animation = 'ore-pulse 1.5s infinite alternate';
                }
                
                checkFinalize();
            };
            
            
            // Telemetry listener for ETA calculation
            const telemetryListener = (e) => {
                const { completed, total } = e.detail;
                const progressPct = 25 + ((completed / total) * 70);
                bar.style.width = `${progressPct}%`;
                microTxt.textContent = `${completed}/${total}`;
                
                if (completed > 10) {
                    const elapsed = Date.now() - startTime;
                    const remainingSecs = Math.ceil((elapsed / completed) * (total - completed) / 1000);
                    etaTxt.textContent = `ETA: ${remainingSecs}s`;
                }
            };
            
            const readyListener = function(e) { if (e.data.type === 'CACHE_READY') finalizeCache(); };
            window.addEventListener('cache-telemetry', telemetryListener);
            window.worker.addEventListener('message', readyListener);
            
            // Wire Escape Hatch
            document.getElementById('bootSkipBtn').onclick = finalizeCache;
            
            document.getElementById('bootDisableBtn').onclick = function() {
                window.worker.postMessage({ type: 'ABORT_CACHE' });
                window.DISABLE_ASSET_RENDERS = true;
                finalizeCache();
            };
            
            
            // World Upload Integration
            document.getElementById('worldUpload').addEventListener('change', function earlyUploadTrigger(e) {
                if (!e.target.files[0]) return;
                
                worldComplete = false;
                
                // Reset the UI from the amber "Awaiting" state just in case it was triggered
                macroTxt.textContent = "Building asset cache";
                macroTxt.style.color = "#ccc";
                bar.style.background = "var(--mc-green)";
                
                document.getElementById('bootMountContainer').style.display = 'none';
                document.getElementById('worldListContainer').style.display = 'flex';
                
                const wBarContainer = document.getElementById('worldBarContainer');
                
                
                const wBar = document.getElementById('worldProgressBar');
                const wPct = document.getElementById('worldMountPercent');
                wBarContainer.style.display = 'flex';
                
                const wS1 = document.getElementById('mcw-step-1');
                const wI1 = document.getElementById('mcw-i-1');
                const wS2 = document.getElementById('mcw-step-2');
                const wI2 = document.getElementById('mcw-i-2');
                const wS3 = document.getElementById('mcw-step-3');
                const wI3 = document.getElementById('mcw-i-3');
                
                wS1.style.color = '#fff';
                wI1.innerHTML = '<span style="color: var(--mc-green);">●</span>';
                wBar.style.width = '15%';
                wPct.textContent = '15%';
                
                const statusSniffer = function(evt) {
                    if (evt.data.type === 'STATUS') {
                        const msg = evt.data.payload.toLowerCase();
                        if (msg.includes('sweep') || msg.includes('found') || msg.includes('leveldb')) {
                            wI1.innerHTML = '<span style="color: var(--mc-green);">✔</span>';
                            wS2.style.color = '#fff';
                            wI2.innerHTML = '<span class="step-loading">●</span>';
                            wBar.style.width = '50%';
                            wPct.textContent = '50%';
                        }
                        if (msg.includes('nbt')) {
                            wI2.innerHTML = '<span style="color: var(--mc-green);">✔</span>';
                            wS3.style.color = '#fff';
                            wI3.innerHTML = '<span class="step-loading">●</span>';
                            wBar.style.width = '75%';
                            wPct.textContent = '75%';
                        }
                    }
                };
                window.worker.addEventListener('message', statusSniffer);
                
                window.addEventListener('world-parsed', () => {
                    wI3.innerHTML = '<span style="color: var(--mc-green);">✔</span>';
                    wBar.style.width = '100%';
                    wPct.textContent = '100%';
                    window.worker.removeEventListener('message', statusSniffer);
                    
                    setTimeout(() => {
                        worldComplete = true;
                        checkFinalize();
                    }, 800);
                }, { once: true });
                
                this.removeEventListener('change', earlyUploadTrigger);
            });
            
            window.worker.postMessage({ type: 'PRECACHE_ASSETS', payload: { dict: window.mcDict, meta: metaObject } });
        });
        
    } catch (err) {
        macroTxt.textContent = "Boot Sequence Failed.";
        macroTxt.style.color = "#ff5555";
        printLog(`Boot error: ${err.message}`, 'error');
    }
}

window.addEventListener('DOMContentLoaded', runBootSequence);

// --- 11. LEGACY DATA / DAMAGE ENGINE ---
window.mcDataDictionary = {
    'minecraft:potion': { 0: 'Water Bottle', 6: 'Night Vision', 7: 'Invisibility', 8: 'Leaping', 9: 'Fire Resistance', 10: 'Swiftness', 11: 'Slowness', 12: 'Water Breathing', 13: 'Healing', 14: 'Harming', 15: 'Poison', 16: 'Regeneration', 17: 'Strength', 18: 'Weakness', 36: 'Slow Falling' },
    'minecraft:splash_potion': { 0: 'Water Bottle', 6: 'Night Vision', 7: 'Invisibility', 8: 'Leaping', 9: 'Fire Resistance', 10: 'Swiftness', 11: 'Slowness', 12: 'Water Breathing', 13: 'Healing', 14: 'Harming', 15: 'Poison', 16: 'Regeneration', 17: 'Strength', 18: 'Weakness', 36: 'Slow Falling' },
    'minecraft:lingering_potion': { 0: 'Water Bottle', 6: 'Night Vision', 7: 'Invisibility', 8: 'Leaping', 9: 'Fire Resistance', 10: 'Swiftness', 11: 'Slowness', 12: 'Water Breathing', 13: 'Healing', 14: 'Harming', 15: 'Poison', 16: 'Regeneration', 17: 'Strength', 18: 'Weakness', 36: 'Slow Falling' },
    'minecraft:wool': { 0: 'White', 1: 'Orange', 2: 'Magenta', 3: 'Light Blue', 4: 'Yellow', 5: 'Lime', 6: 'Pink', 7: 'Gray', 8: 'Light Gray', 9: 'Cyan', 10: 'Purple', 11: 'Blue', 12: 'Brown', 13: 'Green', 14: 'Red', 15: 'Black' },
    'minecraft:dye': { 0: 'Black (Ink)', 1: 'Red', 2: 'Green', 3: 'Brown (Cocoa)', 4: 'Blue (Lapis)', 5: 'Purple', 6: 'Cyan', 7: 'Light Gray', 8: 'Gray', 9: 'Pink', 10: 'Lime', 11: 'Yellow', 12: 'Light Blue', 13: 'Magenta', 14: 'Orange', 15: 'White (Bone Meal)' },
    'minecraft:log': { 0: 'Oak', 1: 'Spruce', 2: 'Birch', 3: 'Jungle' },
    'minecraft:log2': { 0: 'Acacia', 1: 'Dark Oak' },
    'minecraft:anvil': { 0: 'Intact', 1: 'Slightly Damaged', 2: 'Very Damaged' }
};

function updateDamageUI(itemId, currentDamage = 0) {
    const numInput = document.getElementById('editItemDamage');
    const selInput = document.getElementById('editItemDamageSelect');
    
    // Normalize ID just in case
    const normalizedId = itemId.startsWith('minecraft:') ? itemId : 'minecraft:' + itemId;
    
    if (window.mcDataDictionary[normalizedId]) {
        // Swap to Select
        numInput.style.display = 'none';
        selInput.style.display = 'block';
        selInput.innerHTML = '';
        
        const dict = window.mcDataDictionary[normalizedId];
        let foundMatch = false;
        
        for (const [val, name] of Object.entries(dict)) {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = `${val} - ${name}`;
            if (parseInt(val) === parseInt(currentDamage)) {
                opt.selected = true;
                foundMatch = true;
            }
            selInput.appendChild(opt);
        }
        
        // Edge case: item has a damage value not in our dictionary
        if (!foundMatch) {
            const opt = document.createElement('option');
            opt.value = currentDamage;
            opt.textContent = `Custom Data: ${currentDamage}`;
            opt.selected = true;
            selInput.appendChild(opt);
        }
    } else {
        // Swap back to standard Number input
        numInput.style.display = 'block';
        selInput.style.display = 'none'; // Native select is hidden
        numInput.value = currentDamage;
    }
    
    // Command OreUI to rebuild and sync with the native visibility state!
    if (window.OreUI) {
        OreUI.build(selInput); 
    }
}


// --- 12. MINI-GRID CONTAINER ENGINE ---
function getItemWeight(itemOrId, fallbackCount = 1) {
    let id = '';
    let count = fallbackCount;
    let nestedItems = [];
    
    // Support both simple string lookups and full NBT object parsing
    if (typeof itemOrId === 'string') {
        id = itemOrId;
    } else if (itemOrId) {
        id = itemOrId.Name ? (itemOrId.Name.valueOf ? itemOrId.Name.valueOf() : itemOrId.Name) : '';
        count = itemOrId.Count !== undefined ? (itemOrId.Count.valueOf ? itemOrId.Count.valueOf() : itemOrId.Count) : 1;
        if (itemOrId.tag && itemOrId.tag.Items) {
            nestedItems = itemOrId.tag.Items.valueOf ? itemOrId.tag.Items.valueOf() : itemOrId.tag.Items;
        }
    }
    
    if (!id) return 0;
    const search = id.replace('minecraft:', '').toLowerCase();
    
    const unstackable = ['sword', 'pickaxe', 'axe', 'shovel', 'hoe', 'helmet', 'chestplate', 'leggings', 'boots', 'potion', 'bed', 'boat', 'minecart', 'elytra', 'horse_armor', 'saddle', 'trident', 'shield', 'crossbow', 'bow', 'fishing_rod', 'flint_and_steel', 'shears', 'totem', 'music_disc', 'stew', 'soup', 'pattern'];
    const stack16 = ['ender_pearl', 'snowball', 'egg', 'sign', 'banner', 'bucket', 'honey_bottle', 'armor_stand'];
    
    let unitWeight = 1;
    if (unstackable.some(u => search.includes(u))) {
        unitWeight = 64;
    } else if (stack16.some(u => search.includes(u))) {
        unitWeight = 4;
    } else if (search.includes('bundle')) {
        let innerWeight = 0;
        // Recursively calculate the weight of all items held inside this bundle
        if (nestedItems && Array.isArray(nestedItems)) {
            nestedItems.forEach(inner => {
                innerWeight += getItemWeight(inner);
            });
        }
        unitWeight = 4 + innerWeight;
    }
    
    return unitWeight * count;
}


function renderNestedGrid() {
    const grid = document.getElementById('nestedContainerGrid');
    const weightUI = document.getElementById('bundleWeightUI');
    if (!grid) return;
    grid.innerHTML = '';
    
    const isBundle = window.activeNestedContainerType === 'bundle';
    
    // Toggle Bundle UI state vs Shulker UI state
    if (isBundle && weightUI) {
        weightUI.style.display = 'block';
        let currentWeight = 0;
        window.activeNestedItems.forEach(item => {
            currentWeight += getItemWeight(item);
        });
        document.getElementById('bundleWeightText').textContent = `${currentWeight} / 64`;
        document.getElementById('bundleWeightBar').style.width = `${Math.min((currentWeight / 64) * 100, 100)}%`;
        document.getElementById('bundleWeightBar').style.background = currentWeight > 64 ? '#ff5555' : '#aa55ff';
        
        // Morph the grid into a continuous horizontal flowing list
        grid.style.display = 'flex';
        grid.style.flexWrap = 'wrap';
        grid.style.alignContent = 'flex-start';
    } else if (weightUI) {
        weightUI.style.display = 'none';
        grid.style.display = 'grid'; // Restore 9-slot grid layout for Shulkers
    }
    
    // Bundles display their active items, plus exactly 1 trailing empty slot for adding new data.
    const slotCount = isBundle ? window.activeNestedItems.length + 1 : 27;
    
    for (let i = 0; i < slotCount; i++) {
        const slotDiv = document.createElement('div');
        slotDiv.className = 'mc-slot';
        slotDiv.style.width = isBundle ? '40px' : '100%';
        slotDiv.style.height = isBundle ? '40px' : 'auto';
        slotDiv.style.minHeight = isBundle ? '40px' : '34px'; // CRITICAL: Forces empty slots to render!
        slotDiv.style.aspectRatio = '1/1';
        
        let item = null;
        if (isBundle) {
            item = i < window.activeNestedItems.length ? window.activeNestedItems[i] : null;
        } else {
            item = window.activeNestedItems.find(n => (n.Slot && n.Slot.valueOf ? n.Slot.valueOf() : n.Slot) == i);
        }
        
        if (item) {
            const id = item.Name ? item.Name.replace('minecraft:', '') : 'unknown';
            const count = item.Count !== undefined ? (item.Count.valueOf ? item.Count.valueOf() : item.Count) : 1;
            
            const graphicElement = generateSlotGraphic(id, item.tag);
            slotDiv.appendChild(graphicElement);
            
            
            if (count > 1) {
                const badge = document.createElement('span');
                badge.style.cssText = 'position: absolute; bottom: 2px; right: 4px; font-size: 0.8rem; color: #fff; text-shadow: 2px 2px 0 #000; font-weight: bold; z-index: 4;';
                badge.textContent = count;
                slotDiv.appendChild(badge);
            }
            
            slotDiv.onclick = () => {
                document.getElementById('quickNestedSlot').value = i;
                document.getElementById('quickNestedId').value = item.Name || '';
                document.getElementById('quickNestedCount').value = count;
                document.getElementById('nestedNbtInjector').style.display = 'block';
                
                const customName = item.tag && item.tag.display && item.tag.display.Name ? item.tag.display.Name : '';
                document.getElementById('nestedInjectName').value = customName;
                
                const enchContainer = document.getElementById('nestedCurrentEnchants');
                if (item.tag && item.tag.ench && item.tag.ench.length > 0) {
                    const enchList = item.tag.ench.map(e => {
                        const eId = e.id !== undefined ? (e.id.valueOf ? e.id.valueOf() : e.id) : 0;
                        const eLvl = e.lvl !== undefined ? (e.lvl.valueOf ? e.lvl.valueOf() : e.lvl) : 1;
                        const eName = typeof BEDROCK_ENCHANTS !== 'undefined' && BEDROCK_ENCHANTS[eId] ? BEDROCK_ENCHANTS[eId] : `Unknown (${eId})`;
                        return `<span style="color: #aa55ff;">${eName} ${eLvl}</span>`;
                    }).join(' | ');
                    enchContainer.innerHTML = `Current: ${enchList}`;
                } else {
                    enchContainer.innerHTML = `Current: None`;
                }
            };
        } else {
            slotDiv.onclick = () => {
                document.getElementById('quickNestedSlot').value = i;
                document.getElementById('quickNestedId').value = '';
                document.getElementById('quickNestedCount').value = 1;
                document.getElementById('nestedNbtInjector').style.display = 'none';
                document.getElementById('quickNestedId').focus();
            };
        }
        grid.appendChild(slotDiv);
    }
}

function addNestedItemUI() {
    const slot = parseInt(document.getElementById('quickNestedSlot').value);
    let id = document.getElementById('quickNestedId').value.trim();
    const count = parseInt(document.getElementById('quickNestedCount').value) || 1;
    
    if (isNaN(slot) || slot < 0) return;
    if (window.activeNestedContainerType !== 'bundle' && slot > 26) return; // Only limit slots if it's a shulker
    
    if (id !== '' && !id.startsWith('minecraft:')) id = 'minecraft:' + id;
    
    // GUARD: Block invalid payload combinations from entering the temporary memory
    if (window.activeNestedContainerType === 'bundle' && id !== '') {
        let tempWeight = 0;
        
        // Preserve inner NBT arrays if we are modifying an existing bundle so its weight isn't lost
        const existingItem = window.activeNestedItems[slot];
        const innerTags = (existingItem && (existingItem.Name === id || existingItem.Name === `minecraft:${id}`) && existingItem.tag) ? existingItem.tag : null;
        
        const simulatedItem = { Name: id, Count: count };
        if (innerTags) simulatedItem.tag = innerTags;
        
        const newWeight = getItemWeight(simulatedItem);
        
        window.activeNestedItems.forEach((item, index) => {
            if (index !== slot) tempWeight += getItemWeight(item);
        });
        
        if (tempWeight + newWeight > 64) {
            printLog(`Bundle rejection! Weight exceeds 64 unit limit.`, 'error');
            alert(`Cannot add item: Bundle capacity exceeded!\nTotal Weight would be: ${tempWeight + newWeight} / 64`);
            return;
        }
    }
    
    if (window.activeNestedContainerType === 'bundle') {
        if (slot < window.activeNestedItems.length) {
            // Modify or delete an existing item in the stack
            if (id === '') window.activeNestedItems.splice(slot, 1);
            else {
                window.activeNestedItems[slot].Name = id;
                window.activeNestedItems[slot].Count = count;
            }
        } else if (id !== '') {
            // Append a brand new item to the end of the stack
            window.activeNestedItems.push({ Slot: window.activeNestedItems.length, Name: id, Count: count, Damage: 0 });
        }
        // Force slot index recalculation so they stay perfectly linear and gapless
        window.activeNestedItems.forEach((item, index) => item.Slot = index);
    } else {
        // Shulker array logic
        window.activeNestedItems = window.activeNestedItems.filter(n => (n.Slot && n.Slot.valueOf ? n.Slot.valueOf() : n.Slot) != slot);
        if (id !== '') window.activeNestedItems.push({ Slot: slot, Name: id, Count: count, Damage: 0 });
    }
    
    renderNestedGrid();
    document.getElementById('quickNestedId').value = '';
}

// --- 13. INLINE NESTED INJECTOR LOGIC ---
function injectNestedTag(type) {
    const slot = parseInt(document.getElementById('quickNestedSlot').value);
    const item = window.activeNestedItems.find(n => (n.Slot && n.Slot.valueOf ? n.Slot.valueOf() : n.Slot) == slot);
    
    if (!item) {
        alert("Please Set the item in the slot before applying NBT data!");
        return;
    }
    
    if (!item.tag) item.tag = {};
    
    if (type === 'name') {
        const nameVal = document.getElementById('nestedInjectName').value.trim();
        if (!item.tag.display) item.tag.display = {};
        item.tag.display.Name = nameVal;
        
        if (nameVal === '') delete item.tag.display.Name; // Clear if empty
        printLog(`[Nested] Applied Custom Name to Slot ${slot}`, 'info');
        return;
    }
    
    // Helper for applying enchants to the nested array
    const applyEnchant = (enchId, enchLvl) => {
        if (!item.tag.ench) item.tag.ench = [];
        const existing = item.tag.ench.find(e => e.id === enchId || (e.id && e.id.valueOf() === enchId));
        if (existing) {
            existing.lvl = enchLvl;
        } else {
            item.tag.ench.push({ id: enchId, lvl: enchLvl });
        }
    };
    
    if (type === 'enchant_manual') {
        const enchId = parseInt(document.getElementById('nestedEnchSelect').value);
        const enchLvl = parseInt(document.getElementById('nestedEnchLevel').value) || 1;
        applyEnchant(enchId, enchLvl);
        printLog(`[Nested] Applied Manual Enchant ID ${enchId} Lvl ${enchLvl} to Slot ${slot}`, 'info');
        
    } else if (type === 'enchant_smart') {
        let profile = document.getElementById('nestedEnchProfile').value;
        const powerStr = document.getElementById('nestedEnchPower').value;
        const itemId = document.getElementById('quickNestedId').value.toLowerCase() || 'unknown';
        
        if (profile === 'auto') {
            if (itemId.includes('helmet')) profile = 'helmet';
            else if (itemId.includes('chestplate')) profile = 'chestplate';
            else if (itemId.includes('leggings')) profile = 'leggings';
            else if (itemId.includes('boots')) profile = 'boots';
            else if (itemId.includes('pickaxe') || itemId.includes('axe') || itemId.includes('shovel') || itemId.includes('hoe')) profile = 'tools_fortune';
            else if (itemId.includes('bow')) profile = 'bow';
            else if (itemId.includes('trident')) profile = 'trident';
            else if (itemId.includes('elytra')) profile = 'elytra';
            else profile = 'sword'; // Treat unknown items as weapons by default
        }
        
        const enchants = ENCHANT_PROFILES[profile];
        if (!enchants) return;
        
        enchants.forEach(id => {
            let lvl = 1;
            if (powerStr === 'legit') lvl = LEGIT_MAX[id] || 1;
            else lvl = parseInt(powerStr);
            applyEnchant(id, lvl);
        });
        printLog(`[Nested] Applied Smart Profile '${profile}' (${powerStr}) to Slot ${slot}`, 'info');
    }
    
    // Auto-refresh the readout by simulating a click on the currently active grid slot!
    const gridDiv = document.getElementById('nestedContainerGrid').children[slot];
    if (gridDiv) gridDiv.click();
}

// --- BULK ADMIN ACTION ROUTER ---
document.addEventListener('DOMContentLoaded', () => {
    const sortSelect = document.getElementById('adminSortSelect');
    const extractSelect = document.getElementById('adminExtractSelect');
    const clearSelect = document.getElementById('adminClearSelect');

    const executeClear = (action) => {
        const playerIndex = document.getElementById('playerSelector').value;
        if (!window.cachedPlayers || !window.cachedPlayers[playerIndex]) return;
        const player = window.cachedPlayers[playerIndex];

        let typesToClear = [];
        if (action === 'clear_hotbar') typesToClear = ['Hotbar'];
        else if (action === 'clear_inventory') typesToClear = ['Inventory'];
        else if (action === 'clear_equipped') typesToClear = ['Armor', 'Offhand'];
        else if (action === 'clear_all') {
            if (!confirm("NUCLEAR WARNING: Are you sure you want to completely wipe these items? This cannot be undone!")) return;
            typesToClear = ['Hotbar', 'Inventory', 'Armor', 'Offhand'];
        }

        // Update UI State: Filter arrays in-place to preserve NBTify prototype references
        const nbt = player.data;
        const getList = (name) => nbt[name] || (nbt.data && nbt.data[name]) || (nbt.value && nbt.value[name]);
        
        typesToClear.forEach(type => {
            if (type === 'Hotbar') {
                let list = getList('Inventory');
                if (list) {
                    if (list.valueOf) list = list.valueOf();
                    // Keep only items that are NOT in slots 0-8
                    const remaining = list.filter(i => (i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : i.Slot) > 8);
                    list.length = 0;
                    remaining.forEach(i => list.push(i));
                }
            } else if (type === 'Inventory') {
                let list = getList('Inventory');
                if (list) {
                    if (list.valueOf) list = list.valueOf();
                    // Keep ONLY items that ARE in the hotbar (0-8)
                    const remaining = list.filter(i => (i.Slot && i.Slot.valueOf ? i.Slot.valueOf() : i.Slot) <= 8);
                    list.length = 0;
                    remaining.forEach(i => list.push(i));
                }
            } else {
                let list = getList(type);
                if (list) {
                    if (list.valueOf) list = list.valueOf();
                    list.length = 0; // Completely nuke Armor/Offhand
                }
            }
        });


        // Command background WASM to execute identical wipe
        // Command background WASM to execute identical wipe
        window.worker.postMessage({
            type: 'CLEAR_SLOTS',
            payload: { playerId: player.id, typesToClear }
        });

        renderSelectedPlayer();
    };

    const executeExtract = () => {
        const playerIndex = document.getElementById('playerSelector').value;
        if (!window.cachedPlayers || !window.cachedPlayers[playerIndex]) return;
        const player = window.cachedPlayers[playerIndex];

        const nbt = player.data;
        const getList = (name) => nbt[name] || (nbt.data && nbt.data[name]) || (nbt.value && nbt.value[name]);
        
        let invList = getList('Inventory');
        if (!invList) return;
        if (invList.valueOf) invList = invList.valueOf();

        const getExactName = (item) => {
            let n = item.Name && item.Name.valueOf ? item.Name.valueOf() : (item.Name || '');
            return n.replace('minecraft:', '').toLowerCase();
        };

        const isContainer = (n) => n.startsWith('shulkerbox') || n.endsWith('bundle');

        const containers = [];
        const looseItems = [];

        // 1. Separate containers from valid loose items
        invList.forEach(item => {
            const name = getExactName(item);
            if (!name) return; // IGNORE ghost/empty slots!
            
            if (isContainer(name)) {
                containers.push(item);
            } else {
                looseItems.push(item);
            }
        });

        if (looseItems.length === 0) {
            printLog('[Admin] No loose items found to extract.', 'warn');
            return;
        }

        // 2. Map all available slots (0 to 35) not occupied by existing containers
        const containerSlots = containers.map(c => c.Slot && c.Slot.valueOf ? c.Slot.valueOf() : (c.Slot || 0));
        const availableSlots = [];
        for (let i = 0; i < 36; i++) {
            if (!containerSlots.includes(i)) availableSlots.push(i);
        }

        const newShulkers = [];
        
        // 3. Chunk loose items into groups of 27
        for (let i = 0; i < looseItems.length; i += 27) {
            const chunk = looseItems.slice(i, i + 27);
            
            // Re-index their internal slots 0-26
            chunk.forEach((item, index) => {
                item.Slot = index;
            });

            // Create a vanilla-friendly shulker object wrapper
            const shulker = {
                Count: 1,
                Damage: 0,
                Name: 'minecraft:undyed_shulker_box',
                Slot: availableSlots[newShulkers.length], // Claim the lowest available absolute slot
                tag: {
                    Items: chunk
                }
            };
            newShulkers.push(shulker);
        }


        // 4. Overwrite inventory array safely
        invList.length = 0;
        containers.forEach(c => invList.push(c));
        newShulkers.forEach(s => invList.push(s));

        window.worker.postMessage({
            type: 'EXTRACT_ITEMS',
            payload: { playerId: player.id }
        });
        
        renderSelectedPlayer();
        printLog(`[Admin] Extracted ${looseItems.length} loose items into ${newShulkers.length} Shulker Box(es).`, 'success');
        };
        
        const executeSort = (sortMode) => {
            const playerIndex = document.getElementById('playerSelector').value;
            if (!window.cachedPlayers || !window.cachedPlayers[playerIndex]) return;
            const player = window.cachedPlayers[playerIndex];
            
            const nbt = player.data;
            const getList = (name) => nbt[name] || (nbt.data && nbt.data[name]) || (nbt.value && nbt.value[name]);
            let invList = getList('Inventory');
            if (!invList) return;
            if (invList.valueOf) invList = invList.valueOf();
            
            const hotbar = [];
            const mainItems = [];
            
            // 1. Separate Hotbar and strip ghosts
            invList.forEach(item => {
                const name = item.Name && item.Name.valueOf ? item.Name.valueOf() : item.Name;
                if (!name) return;
                let slot = item.Slot && item.Slot.valueOf ? item.Slot.valueOf() : item.Slot;
                if (slot <= 8) hotbar.push(item);
                else mainItems.push(item);
            });
            
        // 2. Group items by a strict fingerprint (Name + Damage + NBT String) to protect enchantments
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
            
            // 3. Overflow Limits Calculator
            const getOverflowCap = (n) => {
                const clean = n.toLowerCase();
                if (clean.match(/(sword|pickaxe|axe|shovel|hoe|helmet|chestplate|leggings|boots|potion|minecart|boat|shulker|bed|book|saddle|armor|bow|shield|elytra|trident|bundle)/)) return 2; // 1 -> 2
                if (clean.match(/(egg|pearl|snowball|sign|bucket|honey_bottle|banner)/)) return 31; // 16 -> 31
                return 127; // 64 -> 127
            };
            
            // 4. Sort the groups alphabetically
            let sortedKeys = Object.keys(groups);
            if (sortMode === 'sort_alpha' || sortMode === 'sort_category') {
                sortedKeys.sort((a, b) => groups[a].name.localeCompare(groups[b].name));
            }
            
            const condensedItems = [];
            let currentSlot = 9;
            
            // 5. Chunk items based on overflow caps and assign sequential slots
            sortedKeys.forEach(k => {
                const g = groups[k];
                const cap = getOverflowCap(g.name);
                let remaining = g.totalCount;
                
                while (remaining > 0 && currentSlot <= 35) {
                    const take = Math.min(remaining, cap);
                    remaining -= take;
                    
                    // Recycle existing object references where possible to preserve NBTify prototypes!
                    let reusedItem = g.refs.pop() || JSON.parse(JSON.stringify(condensedItems[condensedItems.length - 1]));
                    reusedItem.Count = take;
                    reusedItem.Slot = currentSlot++;
                    condensedItems.push(reusedItem);
                }
            });
            
            // 6. Overwrite array safely
            invList.length = 0;
            hotbar.forEach(i => invList.push(i));
            condensedItems.forEach(i => invList.push(i));
            
            window.worker.postMessage({
                type: 'SORT_ITEMS',
                payload: { playerId: player.id, sortMode }
            });
            
            renderSelectedPlayer();
            printLog(`[Admin] Sorted inventory using overflow stack limits!`, 'success');
        };
        
        const handleAdminAction = (selectElement, actionType) => {
            selectElement.addEventListener('change', (e) => {
                const action = e.target.value;
                if (!action) return;
                
                console.log(`[Admin] Executing ${actionType}: ${action}`);
                
                if (actionType === 'Clear') executeClear(action);
                else if (actionType === 'Extract') executeExtract();
                else if (actionType === 'Sort') executeSort(action);
                
                // Reset the ribbon back to placeholder immediately
                e.target.selectedIndex = 0;
                if (window.OreUI) window.OreUI.sync(e.target);
            });
        };


    if (sortSelect) handleAdminAction(sortSelect, 'Sort');
    if (extractSelect) handleAdminAction(extractSelect, 'Extract');
    if (clearSelect) handleAdminAction(clearSelect, 'Clear');
});

// --- TROPICAL FISH VARIANT MATH ---

window.buildTropicalFishVariant = function() {
    const s = parseInt(document.getElementById('tfSize').value) || 0;
    const p = parseInt(document.getElementById('tfPattern').value) || 0;
    const b = parseInt(document.getElementById('tfBaseColor').value) || 0;
    const c = parseInt(document.getElementById('tfPatternColor').value) || 0;
    
    // Construct the 32-bit variant integer using Bedrock's exact byte offsets
    const variant = s + (p * 256) + (b * 65536) + (c * 16777216);
    document.getElementById('editEntityVariantCustom').value = variant;
};

window.reverseTropicalFishVariant = function() {
    const v = parseInt(document.getElementById('editEntityVariantCustom').value);
    if (!isNaN(v)) {
        // Unpack the bits into the respective bytes
        const s = v & 255;
        const p = (v >> 8) & 255;
        const b = (v >> 16) & 255;
        const c = (v >> 24) & 255;
        
        // Safety bounds check so we don't accidentally corrupt the UI with non-fish data
        if (s <= 1) document.getElementById('tfSize').value = s;
        if (p <= 5) document.getElementById('tfPattern').value = p;
        if (b <= 15) document.getElementById('tfBaseColor').value = b;
        if (c <= 15) document.getElementById('tfPatternColor').value = c;
    }
};

// --- MAP VIEWPORT & TRANSFORM ENGINE ---
window.mapTransform = { x: 0, y: 0, scale: 1 };
let isMapDragging = false;
let startMapPan = { x: 0, y: 0 };
let initialPinchDist = null;
let initialMapScale = 1;

const mapViewport = document.getElementById('mapViewport');

function updateMapTransform() {
    const activeImg = document.getElementById('mapActiveImage');
    if (activeImg) {
        activeImg.style.transform = `translate(${window.mapTransform.x}px, ${window.mapTransform.y}px) scale(${window.mapTransform.scale})`;
    }
}

window.resetMapTransform = function() {
    window.mapTransform = { x: 0, y: 0, scale: 1 };
    updateMapTransform();
};

if (mapViewport) {
    // Desktop Mouse Events
    mapViewport.addEventListener('mousedown', (e) => {
        isMapDragging = true;
        startMapPan = { x: e.clientX - window.mapTransform.x, y: e.clientY - window.mapTransform.y };
    });
    window.addEventListener('mousemove', (e) => {
        if (!isMapDragging) return;
        window.mapTransform.x = e.clientX - startMapPan.x;
        window.mapTransform.y = e.clientY - startMapPan.y;
        updateMapTransform();
    });
    window.addEventListener('mouseup', () => { isMapDragging = false; });
    
    mapViewport.addEventListener('wheel', (e) => {
        e.preventDefault();
        window.mapTransform.scale *= e.deltaY > 0 ? 0.9 : 1.1;
        updateMapTransform();
    });

    // Mobile Touch & Pinch Zoom Events
    mapViewport.addEventListener('touchstart', (e) => {
        if (e.touches.length === 2) {
            isMapDragging = false;
            initialPinchDist = Math.hypot(
                e.touches[0].clientX - e.touches[1].clientX,
                e.touches[0].clientY - e.touches[1].clientY
            );
            initialMapScale = window.mapTransform.scale;
        } else if (e.touches.length === 1) {
            isMapDragging = true;
            startMapPan = { x: e.touches[0].clientX - window.mapTransform.x, y: e.touches[0].clientY - window.mapTransform.y };
        }
    }, { passive: false });

    mapViewport.addEventListener('touchmove', (e) => {
        if (e.cancelable) e.preventDefault(); // Prevent page scroll while panning
        if (e.touches.length === 2 && initialPinchDist) {
            const currentDist = Math.hypot(
                e.touches[0].clientX - e.touches[1].clientX,
                e.touches[0].clientY - e.touches[1].clientY
            );
            window.mapTransform.scale = initialMapScale * (currentDist / initialPinchDist);
            updateMapTransform();
        } else if (e.touches.length === 1 && isMapDragging) {
            window.mapTransform.x = e.touches[0].clientX - startMapPan.x;
            window.mapTransform.y = e.touches[0].clientY - startMapPan.y;
            updateMapTransform();
        }
    }, { passive: false });

    mapViewport.addEventListener('touchend', (e) => {
        if (e.touches.length < 2) initialPinchDist = null;
        if (e.touches.length === 0) isMapDragging = false;
    });
}

// --- UPLOAD & RENDER PIPELINE ---
window.handleMapImageUpload = function(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function(e) {
        const activeImg = document.getElementById('mapActiveImage');
        if (activeImg) {
            activeImg.onload = function() {
                window.resetMapTransform();
                activeImg.style.width = '100%';
                activeImg.style.height = '100%';
                activeImg.style.display = 'block';
                const hint = document.getElementById('mapViewportHint');
                if (hint) hint.style.display = 'none';
            };
            activeImg.src = e.target.result;
        }
    };
    reader.readAsDataURL(file);
};

window.generateMapArt = function() {
    const uuidInput = document.getElementById('editMapUuid').value.trim();
    if (!uuidInput) return alert('Please specify a Map UUID first!');

    const activeImg = document.getElementById('mapActiveImage');
    if (!activeImg || !activeImg.src || activeImg.style.display === 'none') {
        return alert('Please upload an image or load a map first!');
    }

    const canvas = document.getElementById('mapArtCanvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    
    // Clear canvas
    ctx.clearRect(0, 0, 128, 128);

    // Project the visual CSS Transform directly onto the 128x128 LevelDB matrix
    const scale = window.mapTransform.scale;
    const bounds = document.getElementById('mapViewport').getBoundingClientRect();
    const ratio = 128 / bounds.width; 
    
    const canvasX = window.mapTransform.x * ratio;
    const canvasY = window.mapTransform.y * ratio;
    
    ctx.save();
    ctx.translate(canvasX, canvasY);
    ctx.scale(scale, scale);
    ctx.drawImage(activeImg, 0, 0, 128, 128);
    ctx.restore();

        const imgData = ctx.getImageData(0, 0, 128, 128).data;

    // Grab the staged config, or default to standard Vanilla properties
    const config = window.activeMapConfig || {
        dimension: 0, scale: 0, xCenter: 0, zCenter: 0, locked: 1, explored: 1
    };

    window.worker.postMessage({
        type: 'GENERATE_MAP_ART',
        payload: { uuid: uuidInput, pixels: imgData, config: config }
    });
    
    alert(`True-Color Map Art processed! The 'map_${uuidInput}' record will be injected into the database upon save.`);
};

// --- MAP CONFIGURATION ---
window.saveMapSettings = function() {
    const scale = parseInt(document.getElementById('mapSettingScale').value) || 0;
    
    // Stage the settings globally so the generator can grab them
    window.activeMapConfig = {
        dimension: parseInt(document.getElementById('mapSettingDimension').value) || 0,
        scale: scale,
        xCenter: parseInt(document.getElementById('mapSettingX').value) || 0,
        zCenter: parseInt(document.getElementById('mapSettingZ').value) || 0,
        locked: document.getElementById('mapSettingLocked').checked ? 1 : 0,
        explored: document.getElementById('mapSettingExplored').checked ? 1 : 0
    };

    alert('Map Configuration staged!\n\nThese properties will be injected into the LevelDB record when you hit "Assign to LevelDB" on the Map Art tab.');
};

// --- INITIALIZATION & DB LOADERS ---
window.generateRandomUuid = function() {
    const newUuid = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER).toString();
    // Forcefully update EVERY element with this ID in case the hidden one is still lingering
    document.querySelectorAll('#editMapUuid').forEach(el => el.value = newUuid);
};

window.initNewMap = function() {
    // Generate a random positive 64-bit UUID placeholder
    const newUuid = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER).toString();

    
    // Inject defaults into the DOM
    document.getElementById('editMapUuid').value = newUuid;
    if (document.getElementById('editMapIndex')) document.getElementById('editMapIndex').value = '0';
    if (document.getElementById('editMapScaling')) document.getElementById('editMapScaling').checked = true;
    
    // Hide the button so it doesn't get clicked twice
    document.getElementById('initMapBtn').style.display = 'none';
    
    // Force the item type to filled_map natively
    document.getElementById('editItemId').value = 'minecraft:filled_map';
    
    alert(`New Map Initialized!\nUUID: ${newUuid}\n\nProceed to the Map Art tab to upload an image!`);
};

window.loadMapFromDB = function() {
    const uuidInput = document.getElementById('editMapUuid').value.trim();
    if (!uuidInput) return alert('Please enter a Map UUID to load!');
    
    const hint = document.getElementById('mapViewportHint');
    if (hint) {
        hint.style.display = 'block';
        hint.innerText = 'SCANNING LEVELDB...';
    }
    
    window.worker.postMessage({
        type: 'LOAD_MAP_ART',
        payload: { uuid: uuidInput }
    });
};
