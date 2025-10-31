const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const readline = require('readline');
const cliProgress = require('cli-progress');
const os = require('os');

// ANSI color codes
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  bgRed: '\x1b[41m',
  bgGreen: '\x1b[42m',
  bgYellow: '\x1b[43m',
  bgBlue: '\x1b[44m'
};

// Configuration
const CONFIG = {
  // Path to uploads folder (relative to this script)
  uploadsPath: path.join(__dirname, '../uploads'),

  quality: {
    jpg: 85,
    png: 90,
    webp: 85
  },
  convertToWebP: true,    // Convert JPG/PNG to WebP
  saveToOriginals: false, // Save optimized images to 'originals' folder instead of replacing
  optimizeWebP: true,     // Optimize existing WebP files
  maxWidth: 2560,         // Max width (maintains aspect ratio)
  maxHeight: 2560,        // Max height (maintains aspect ratio)
  skipOptimized: true,    // Skip files that are already optimized
  extensions: ['.jpg', '.jpeg', '.png', '.gif', '.webp'],
  concurrency: Math.max(2, os.cpus().length - 1) // Parallel processing (leave 1 CPU free)
};

// Stats tracking
const stats = {
  total: 0,
  optimized: 0,
  skipped: 0,
  errors: 0,
  originalSize: 0,
  optimizedSize: 0
};

// Get all image files recursively
function getImageFiles(dir, fileList = []) {
  const files = fs.readdirSync(dir);

  files.forEach(file => {
    const filePath = path.join(dir, file);
    const stat = fs.statSync(filePath);

    if (stat.isDirectory()) {
      // Skip backup folders and other non-image directories
      if (file !== 'originals' && file !== 'node_modules') {
        getImageFiles(filePath, fileList);
      }
    } else {
      const ext = path.extname(file).toLowerCase();
      if (CONFIG.extensions.includes(ext)) {
        fileList.push(filePath);
      }
    }
  });

  return fileList;
}

// Format bytes to human readable
function formatBytes(bytes) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
}

// Ask user a yes/no question
function askQuestion(question) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.toLowerCase().trim() === 'y' || answer.toLowerCase().trim() === 'yes');
    });
  });
}

// Optimize a single image
async function optimizeImage(filePath, progressBar = null) {
  try {
    const ext = path.extname(filePath).toLowerCase();
    
    // Check if file exists and is accessible
    if (!fs.existsSync(filePath)) {
      stats.errors++;
      if (!progressBar) console.error(`${colors.red}   [ERROR] File not found${colors.reset}`);
      return;
    }

    const originalStats = fs.statSync(filePath);
    const originalSize = originalStats.size;

    stats.originalSize += originalSize;

    // Backup original to 'originals' folder if enabled
    if (CONFIG.saveToOriginals) {
      const originalsDir = path.join(path.dirname(filePath), 'originals');
      if (!fs.existsSync(originalsDir)) {
        fs.mkdirSync(originalsDir, { recursive: true });
      }
      const backupPath = path.join(originalsDir, path.basename(filePath));
      if (!fs.existsSync(backupPath)) {
        fs.copyFileSync(filePath, backupPath);
      }
    }

    // Load image and get metadata
    const metadata = await sharp(filePath).metadata();

    // Determine if resize is needed
    const needsResize = metadata.width > CONFIG.maxWidth || metadata.height > CONFIG.maxHeight;

    // Optimize based on format
    if (ext === '.jpg' || ext === '.jpeg') {
      let pipeline = sharp(filePath);
      if (needsResize) {
        pipeline = pipeline.resize(CONFIG.maxWidth, CONFIG.maxHeight, {
          fit: 'inside',
          withoutEnlargement: true
        });
      }
      await pipeline
        .jpeg({ quality: CONFIG.quality.jpg, progressive: true, mozjpeg: true })
        .toFile(filePath + '.tmp');

      // Also create WebP version if enabled
      if (CONFIG.convertToWebP) {
        const webpPath = filePath.replace(/\.(jpg|jpeg)$/i, '.webp');
        let webpPipeline = sharp(filePath);
        if (needsResize) {
          webpPipeline = webpPipeline.resize(CONFIG.maxWidth, CONFIG.maxHeight, {
            fit: 'inside',
            withoutEnlargement: true
          });
        }
        await webpPipeline
          .webp({ quality: CONFIG.quality.webp })
          .toFile(webpPath);
      }
    } else if (ext === '.png') {
      let pipeline = sharp(filePath);
      if (needsResize) {
        pipeline = pipeline.resize(CONFIG.maxWidth, CONFIG.maxHeight, {
          fit: 'inside',
          withoutEnlargement: true
        });
      }
      await pipeline
        .png({ quality: CONFIG.quality.png, compressionLevel: 9, effort: 10 })
        .toFile(filePath + '.tmp');

      // Also create WebP version if enabled
      if (CONFIG.convertToWebP) {
        const webpPath = filePath.replace(/\.png$/i, '.webp');
        let webpPipeline = sharp(filePath);
        if (needsResize) {
          webpPipeline = webpPipeline.resize(CONFIG.maxWidth, CONFIG.maxHeight, {
            fit: 'inside',
            withoutEnlargement: true
          });
        }
        await webpPipeline
          .webp({ quality: CONFIG.quality.webp, lossless: false })
          .toFile(webpPath);
      }
    } else if (ext === '.gif') {
      // GIF optimization is limited, just resize if needed
      let pipeline = sharp(filePath);
      if (needsResize) {
        pipeline = pipeline.resize(CONFIG.maxWidth, CONFIG.maxHeight, {
          fit: 'inside',
          withoutEnlargement: true
        });
      }
      await pipeline.gif().toFile(filePath + '.tmp');
    } else if (ext === '.webp') {
      // Check if WebP optimization is enabled
      if (!CONFIG.optimizeWebP) {
        stats.optimizedSize += originalSize;
        stats.skipped++;
        if (!progressBar) console.log(`${colors.yellow}   [SKIP] WebP optimization disabled${colors.reset}`);
        return;
      }
      
      // Optimize existing WebP files using buffer to avoid file locking
      try {
        let inputBuffer;
        try {
          inputBuffer = fs.readFileSync(filePath);
        } catch (readErr) {
          // File might be locked, wait and retry once
          await new Promise(resolve => setTimeout(resolve, 500));
          inputBuffer = fs.readFileSync(filePath);
        }
        
        let pipeline = sharp(inputBuffer);
        if (needsResize) {
          pipeline = pipeline.resize(CONFIG.maxWidth, CONFIG.maxHeight, {
            fit: 'inside',
            withoutEnlargement: true
          });
        }
        
        const outputBuffer = await pipeline
          .webp({ quality: CONFIG.quality.webp })
          .toBuffer();
        
        const newSize = outputBuffer.length;
        const saved = originalSize - newSize;
        
        // Only write if there's actual savings (more than 1% reduction)
        if (saved > (originalSize * 0.01)) {
          // Write optimized buffer to file (replaces original)
          try {
            fs.writeFileSync(filePath, outputBuffer);
          } catch (writeErr) {
            // File might be locked, wait and retry once
            await new Promise(resolve => setTimeout(resolve, 500));
            fs.writeFileSync(filePath, outputBuffer);
          }
          
          stats.optimizedSize += newSize;
          stats.optimized++;
          const savedPercent = ((saved / originalSize) * 100).toFixed(1);
          if (!progressBar) console.log(`${colors.green}   [OK] Saved ${formatBytes(saved)} (${savedPercent}%)${colors.reset}`);
        } else {
          // Keep original - already well optimized
          stats.optimizedSize += originalSize;
          stats.skipped++;
          const changePercent = ((saved / originalSize) * 100).toFixed(1);
          if (!progressBar) console.log(`${colors.yellow}   [SKIP] Already optimized (${changePercent}% potential)${colors.reset}`);
        }
      } catch (webpErr) {
        // If Sharp fails to process (file might be corrupted or already highly optimized)
        stats.optimizedSize += originalSize;
        stats.skipped++;
        if (!progressBar) console.log(`${colors.yellow}   [SKIP] Already optimized${colors.reset}`);
      }
      return; // Exit early for WebP to avoid duplicate processing
    }

    // Wait a bit for file handles to be released (Windows issue)
    await new Promise(resolve => setTimeout(resolve, 100));

    // Replace original with optimized
    const tmpStats = fs.statSync(filePath + '.tmp');
    const newSize = tmpStats.size;

    // Only replace if size is smaller or similar
    if (newSize <= originalSize) {
      // Retry logic for Windows file locking when replacing original
      let retries = 3;
      while (retries > 0) {
        try {
          fs.unlinkSync(filePath);
          fs.renameSync(filePath + '.tmp', filePath);
          break;
        } catch (err) {
          if (err.code === 'EBUSY' && retries > 1) {
            await new Promise(resolve => setTimeout(resolve, 200));
            retries--;
          } else {
            throw err;
          }
        }
      }
      
      stats.optimizedSize += newSize;
      stats.optimized++;

      const saved = originalSize - newSize;
      const savedPercent = ((saved / originalSize) * 100).toFixed(1);
      if (!progressBar) console.log(`${colors.green}   [OK] Saved ${formatBytes(saved)} (${savedPercent}%)${colors.reset}`);
    } else {
      // Keep original if it's already smaller
      fs.unlinkSync(filePath + '.tmp');
      stats.optimizedSize += originalSize;
      stats.skipped++;
      if (!progressBar) console.log(`${colors.yellow}   [SKIP] Already optimized${colors.reset}`);
    }

  } catch (error) {
    stats.errors++;
    if (!progressBar) console.error(`${colors.red}   [ERROR] ${error.message}${colors.reset}`);
  }
}

// Main function
async function main() {
  console.log(`\n${colors.bright}${colors.cyan}╔════════════════════════════════════════════╗${colors.reset}`);
  console.log(`${colors.bright}${colors.cyan}║      WordPress Image Optimizer             ║${colors.reset}`);
  console.log(`${colors.bright}${colors.cyan}╚════════════════════════════════════════════╝${colors.reset}\n`);

  // Check if uploads folder exists
  if (!fs.existsSync(CONFIG.uploadsPath)) {
    console.error(`${colors.red}[ERROR] Uploads folder not found at ${CONFIG.uploadsPath}${colors.reset}`);
    process.exit(1);
  }

  console.log(`${colors.blue}[TARGET]${colors.reset} ${CONFIG.uploadsPath}\n`);
  console.log(`${colors.magenta}[CONFIG]${colors.reset} Settings:`);
  console.log(`   - JPG Quality: ${CONFIG.quality.jpg}%`);
  console.log(`   - PNG Quality: ${CONFIG.quality.png}%`);
  console.log(`   - WebP Quality: ${CONFIG.quality.webp}%`);
  console.log(`   - Max Dimensions: ${CONFIG.maxWidth}x${CONFIG.maxHeight}px`);
  console.log(`   - Parallel Processing: ${CONFIG.concurrency} images at once\n`);

  // Get all images
  console.log(`${colors.cyan}[SCAN]${colors.reset} Finding images...`);
  const imageFiles = getImageFiles(CONFIG.uploadsPath);
  stats.total = imageFiles.length;

  console.log(`${colors.green}[FOUND]${colors.reset} ${stats.total} images to process\n`);

  if (stats.total === 0) {
    console.log(`${colors.yellow}[WARN] No images found to optimize.${colors.reset}`);
    return;
  }

  // Ask user if they want to backup originals
  const saveToOriginals = await askQuestion(`${colors.blue}[BACKUP]${colors.reset} Backup originals to "originals" folder? (y/n): `);
  CONFIG.saveToOriginals = saveToOriginals;
  
  if (CONFIG.saveToOriginals) {
    console.log(`${colors.green}   [YES] Originals will be backed up${colors.reset}\n`);
  } else {
    console.log(`${colors.red}   [NO] No backup - originals will be replaced${colors.reset}\n`);
  }

  // Ask user if they want to convert to WebP
  const convertToWebP = await askQuestion(`${colors.blue}[WEBP]${colors.reset} Convert JPG/PNG to WebP? (y/n): `);
  CONFIG.convertToWebP = convertToWebP;
  
  if (CONFIG.convertToWebP) {
    console.log(`${colors.green}   [YES] WebP versions will be created${colors.reset}\n`);
  } else {
    console.log(`${colors.red}   [NO] No WebP conversion${colors.reset}\n`);
  }

  // Ask user if they want to optimize existing WebP files
  const optimizeWebP = await askQuestion(`${colors.blue}[OPTIMIZE]${colors.reset} Optimize existing WebP files? (y/n): `);
  CONFIG.optimizeWebP = optimizeWebP;
  
  if (CONFIG.optimizeWebP) {
    console.log(`${colors.green}   [YES] Existing WebP will be optimized${colors.reset}\n`);
  } else {
    console.log(`${colors.red}   [NO] Existing WebP will be skipped${colors.reset}\n`);
  }

  console.log(`${colors.dim}${'━'.repeat(60)}${colors.reset}\n`);

  // Process images with parallel processing and progress bar
  const startTime = Date.now();

  // Create progress bar
  const progressBar = new cliProgress.SingleBar({
    format: `${colors.cyan}[PROGRESS]${colors.reset} |{bar}| {percentage}% | {value}/{total} images | ETA: {eta}s | {filename}`,
    barCompleteChar: '\u2588',
    barIncompleteChar: '\u2591',
    hideCursor: true
  });

  progressBar.start(imageFiles.length, 0, { filename: 'Starting...' });

  // Process images in parallel batches
  let completed = 0;
  for (let i = 0; i < imageFiles.length; i += CONFIG.concurrency) {
    const batch = imageFiles.slice(i, i + CONFIG.concurrency);
    
    await Promise.all(batch.map(async (filePath) => {
      const fileName = path.basename(filePath);
      progressBar.update(completed, { filename: fileName });
      await optimizeImage(filePath, progressBar);
      completed++;
      progressBar.update(completed, { filename: fileName });
    }));
  }

  progressBar.stop();

  const endTime = Date.now();
  const duration = ((endTime - startTime) / 1000).toFixed(2);

  // Print summary
  console.log(`\n${colors.dim}${'━'.repeat(60)}${colors.reset}`);
  console.log(`\n${colors.bright}${colors.green}[COMPLETE] Optimization Finished!${colors.reset}\n`);
  console.log(`${colors.magenta}[STATS]${colors.reset} Statistics:`);
  console.log(`   - Total Images: ${stats.total}`);
  console.log(`   - ${colors.green}Optimized: ${stats.optimized}${colors.reset}`);
  console.log(`   - ${colors.yellow}Skipped: ${stats.skipped}${colors.reset}`);
  console.log(`   - ${colors.red}Errors: ${stats.errors}${colors.reset}`);
  console.log(`\n${colors.blue}[STORAGE]${colors.reset} Space Usage:`);
  console.log(`   - Original Size: ${formatBytes(stats.originalSize)}`);
  console.log(`   - Optimized Size: ${formatBytes(stats.optimizedSize)}`);
  console.log(`   - ${colors.green}Space Saved: ${formatBytes(stats.originalSize - stats.optimizedSize)}${colors.reset}`);

  if (stats.originalSize > 0) {
    const savedPercent = ((stats.originalSize - stats.optimizedSize) / stats.originalSize * 100).toFixed(1);
    console.log(`   - ${colors.bright}${colors.green}Reduction: ${savedPercent}%${colors.reset}`);
  }

  console.log(`\n${colors.cyan}[TIME]${colors.reset} Processing Time: ${duration}s`);
  console.log(`${colors.dim}${'━'.repeat(60)}${colors.reset}\n`);

  if (CONFIG.saveToOriginals) {
    console.log(`${colors.blue}[INFO]${colors.reset} Original images backed up to "originals" folders`);
  }
  if (CONFIG.convertToWebP) {
    console.log(`${colors.blue}[INFO]${colors.reset} WebP versions created for better web performance`);
  }
  console.log('');
}

// Run
main().catch(console.error);
