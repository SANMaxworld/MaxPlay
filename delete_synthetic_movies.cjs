const { initializeApp } = require('firebase/app');
const { initializeFirestore, collection, getDocs, doc, deleteDoc } = require('firebase/firestore');

const firebaseConfig = {
  apiKey: 'AIzaSyB9ru5QTU3Wt8xr8aPPx38NuDhoV87KdQ0',
  authDomain: 'gen-lang-client-0291911037.firebaseapp.com',
  projectId: 'gen-lang-client-0291911037',
  storageBucket: 'gen-lang-client-0291911037.firebasestorage.app',
  messagingSenderId: '596965139357',
  appId: '1:596965139357:web:5a1d0502c7745f44f58574'
};

const app = initializeApp(firebaseConfig);
const db = initializeFirestore(app, {}, 'ai-studio-maxplay-e5163e97-7cd5-4a42-875c-8b5dce9fd72d');

async function cleanBatch() {
  const snap = await getDocs(collection(db, 'content'));
  let deletedCount = 0;
  for (const d of snap.docs) {
    if (d.id.startsWith('content-movie-')) {
      console.log('Deleting synthetic movie:', d.id, d.data().title);
      await deleteDoc(doc(db, 'content', d.id));
      deletedCount++;
    }
  }
  console.log(`Deleted ${deletedCount} synthetic movies.`);
  process.exit(0);
}

cleanBatch().catch(console.error);
