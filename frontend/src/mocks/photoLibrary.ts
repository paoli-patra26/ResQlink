// Unsplash stand-in photographs for DEMO data only (Unsplash License). Verified loading on 2026-12-01.
export interface StockPhoto { id: string; url: string; alt: string; credit: { name: string; url: string }; tags: string[] }
export const photoLibrary: StockPhoto[] = [
  // Dogs
  { id: 'dog-1', url: 'https://images.unsplash.com/photo-1657110605851-ebd3a5fcf650', alt: 'A street dog standing on a road', credit: { name: 'Priyansh Patidar', url: 'https://unsplash.com/@priyanshh32' }, tags: ['dog','street'] },
  { id: 'dog-2', url: 'https://images.unsplash.com/photo-1512728881812-4690c2953d4f', alt: 'White and black puppy', credit: { name: 'Sai Kamal', url: 'https://unsplash.com/@mr_wick' }, tags: ['dog','puppy'] },
  { id: 'dog-3', url: 'https://images.unsplash.com/photo-1626648701445-1f67aeb6e49c', alt: 'Black and white short-coated dogs together outdoors', credit: { name: 'Heshan Weeramanthri', url: 'https://unsplash.com/@kolithaheshan' }, tags: ['dog','street','group'] },
  { id: 'dog-4', url: 'https://images.unsplash.com/photo-1721902187342-ab4e59f36d9b', alt: 'Two indie dogs sitting on a pile of dirt', credit: { name: 'Arvind Mahesh', url: 'https://unsplash.com/@arvindmahesh' }, tags: ['dog','street','group'] },
  { id: 'dog-5', url: 'https://images.unsplash.com/photo-1685986350394-d36d44c77979', alt: 'Brown dog standing under a wooden bench', credit: { name: 'Subro Roy', url: 'https://unsplash.com/@subro_here' }, tags: ['dog','street'] },
  { id: 'dog-6', url: 'https://images.unsplash.com/photo-1709497083548-b6669f390b64', alt: 'Two dogs standing in the street', credit: { name: 'Cthrough', url: 'https://unsplash.com/@cthrough' }, tags: ['dog','street','group'] },
  { id: 'dog-7', url: 'https://images.unsplash.com/photo-1585578488379-31c5504f0424', alt: 'White short-coated dog lying on the ground', credit: { name: 'novi raj', url: 'https://unsplash.com/@noviraj' }, tags: ['dog','resting'] },
  { id: 'dog-8', url: 'https://images.unsplash.com/photo-1592487919110-542826ef2404', alt: 'Brown, white and black dog lying on bare ground in daylight', credit: { name: 'manjur alom', url: 'https://unsplash.com/@manjur121' }, tags: ['dog','resting','street'] },
  { id: 'dog-9', url: 'https://images.unsplash.com/photo-1651040465988-74671931bdce', alt: 'Light-coloured dog lying on the dirt with its mouth open', credit: { name: 'Saif Ahmed', url: 'https://unsplash.com/@craniax' }, tags: ['dog','resting','injured'] },
  { id: 'dog-10', url: 'https://images.unsplash.com/photo-1689789902089-3c62cc09a62f', alt: 'Small brown dog sitting in a dirt field', credit: { name: 'viswaprem anbarasapandian', url: 'https://unsplash.com/@viswaprem' }, tags: ['dog','puppy'] },
  { id: 'dog-11', url: 'https://images.unsplash.com/photo-1596601114285-57adf9901e23', alt: 'Brown short-coated dog sitting on a grey concrete floor', credit: { name: 'Mohan Vamsi Somireddi', url: 'https://unsplash.com/@iammrvamsi' }, tags: ['dog','street'] },
  { id: 'dog-12', url: 'https://images.unsplash.com/photo-1575728762570-ddad36532592', alt: 'Dog lying on the ground in front of a gate', credit: { name: 'Suryaansh Maithani', url: 'https://unsplash.com/@ximinvincible' }, tags: ['dog','resting','street'] },

  // Cats
  { id: 'cat-1', url: 'https://images.unsplash.com/photo-1609779361684-8196b3a0abf1', alt: 'Orange and white short-haired cat', credit: { name: 'Himanshu Choudhary', url: 'https://unsplash.com/@aalochak' }, tags: ['cat','street'] },
  { id: 'cat-2', url: 'https://images.unsplash.com/photo-1614873378890-8a880515b724', alt: 'Brown tabby cat on a grey concrete floor', credit: { name: 'Sanjeev Nagaraj', url: 'https://unsplash.com/@_sanjeev_ngrj_' }, tags: ['cat','street'] },
  { id: 'cat-3', url: 'https://images.unsplash.com/photo-1622015681719-9783953d5305', alt: 'White, brown and black cat', credit: { name: 'Himanshu Choudhary', url: 'https://unsplash.com/@aalochak' }, tags: ['cat','street'] },
  { id: 'cat-4', url: 'https://images.unsplash.com/photo-1716640015450-198e7366f38e', alt: 'Black cat standing on top of a brick wall', credit: { name: 'Praswin Prakashan', url: 'https://unsplash.com/@praswinprakashan' }, tags: ['cat','street'] },
  { id: 'cat-5', url: 'https://images.unsplash.com/photo-1610202711982-72af5b3f4b50', alt: 'Black cat walking on brown dirt in daylight', credit: { name: 'Jayalekshman SJ', url: 'https://unsplash.com/@lekshman' }, tags: ['cat','street'] },
  { id: 'cat-6', url: 'https://images.unsplash.com/photo-1762848023172-2bd8ca699dbc', alt: 'Cat resting on a concrete floor outdoors', credit: { name: 'Kruthivarsh Koduru', url: 'https://unsplash.com/@kruthivarsh' }, tags: ['cat','resting','street'] },
  { id: 'cat-7', url: 'https://images.unsplash.com/photo-1594556035633-94c28a92de37', alt: 'Brown tabby cat on a grey concrete floor', credit: { name: 'Boudhayan Bardhan', url: 'https://unsplash.com/@yan_slg' }, tags: ['cat','street'] },
  { id: 'cat-8', url: 'https://images.unsplash.com/photo-1795191215778-7d35914b1796', alt: 'Tabby cat sitting on a carved stone ledge in front of a temple', credit: { name: 'Sushanta Rokka', url: 'https://unsplash.com/@sanoyatra' }, tags: ['cat','street'] },

  // Cows
  { id: 'cow-1', url: 'https://images.unsplash.com/photo-1694886320877-b59284ac2b79', alt: 'Cow walking down a street next to a car', credit: { name: 'Gayatri Malhotra', url: 'https://unsplash.com/@gmalhotra' }, tags: ['cow','street'] },
  { id: 'cow-2', url: 'https://images.unsplash.com/photo-1494873356841-32cf496bcaef', alt: 'Cattle on a street near a motorcycle during the day', credit: { name: 'Adam Sherez', url: 'https://unsplash.com/@mr_sherez' }, tags: ['cow','street'] },
  { id: 'cow-3', url: 'https://images.unsplash.com/photo-1684997919603-6ada3298619f', alt: 'Bull standing in the middle of a street', credit: { name: 'Touann Gatouillat Vergos', url: 'https://unsplash.com/@touann' }, tags: ['cow','street'] },

  // Birds
  { id: 'bird-1', url: 'https://images.unsplash.com/photo-1768750075385-ec8741063e8b', alt: 'Pigeon with grey and white feathers looking away', credit: { name: 'Harsh Mangalam', url: 'https://unsplash.com/@harshmangalam' }, tags: ['bird','pigeon'] },
  { id: 'bird-2', url: 'https://images.unsplash.com/photo-1634750791774-5055bc01925e', alt: 'Green parrot sitting on a power line', credit: { name: 'Ameya Adam', url: 'https://unsplash.com/@ameyaadam' }, tags: ['bird','parrot','street'] },
  { id: 'bird-3', url: 'https://images.unsplash.com/photo-1634750923472-a3b8ce388528', alt: 'Two green parrots on a wire with buildings in the background', credit: { name: 'Ameya Adam', url: 'https://unsplash.com/@ameyaadam' }, tags: ['bird','parrot','street'] },

  // Monkeys
  { id: 'monkey-1', url: 'https://images.unsplash.com/photo-1669908057654-bac6cdbbcb43', alt: 'Monkey sitting on a car', credit: { name: 'Manas Manikoth', url: 'https://unsplash.com/@manasmanikoth' }, tags: ['monkey','street'] },
  { id: 'monkey-2', url: 'https://images.unsplash.com/photo-1669908057074-2632489d8a01', alt: 'Monkey sitting on a ledge', credit: { name: 'Manas Manikoth', url: 'https://unsplash.com/@manasmanikoth' }, tags: ['monkey'] },

  // People caring for animals
  { id: 'care-1', url: 'https://images.unsplash.com/photo-1674802401345-4e6ec9fc2146', alt: 'Person feeding a dog a piece of food', credit: { name: 'Malavika Pradeep', url: 'https://unsplash.com/@mpd33p' }, tags: ['care','dog','feeding'] },
  { id: 'care-2', url: 'https://images.unsplash.com/photo-1594004844563-536a03a6e532', alt: 'Person holding a brown and white short-coated dog', credit: { name: 'Madeline Bowen', url: 'https://unsplash.com/@madelinebowen' }, tags: ['care','dog','volunteer'] },
  { id: 'care-3', url: 'https://images.unsplash.com/photo-1770836037793-95bdbf190f71', alt: 'Veterinarian examining a black and tan dachshund', credit: { name: 'Alexander Mass', url: 'https://unsplash.com/@alexandermassph' }, tags: ['care','dog','vet'] },

  // Veterinary
  { id: 'vet-1', url: 'https://images.unsplash.com/photo-1770836037289-e00e5f351d11', alt: 'Veterinarian examining a dog on an examination table', credit: { name: 'Alexander Mass', url: 'https://unsplash.com/@alexandermassph' }, tags: ['vet','clinic','dog'] },
  { id: 'vet-2', url: 'https://images.unsplash.com/photo-1770836037183-e0b4471fe2c0', alt: 'Veterinarian performing an ultrasound on a dog', credit: { name: 'Alexander Mass', url: 'https://unsplash.com/@alexandermassph' }, tags: ['vet','clinic','dog'] },

  // Shelter
  { id: 'shelter-1', url: 'https://images.unsplash.com/photo-1542715234-bd0adb4249b7', alt: 'Two dogs in a kennel cage during the day', credit: { name: 'Sasha Sashina', url: 'https://unsplash.com/@tsoydottir' }, tags: ['shelter','dog'] },
  { id: 'shelter-2', url: 'https://images.unsplash.com/photo-1675701917791-debd2d61cc4a', alt: 'Brown and white dog behind a metal fence', credit: { name: '12photostory', url: 'https://unsplash.com/@12photography' }, tags: ['shelter','dog'] },
  { id: 'shelter-3', url: 'https://images.unsplash.com/photo-1675701917667-d654fa82e536', alt: 'Small dog sitting behind a metal fence', credit: { name: '12photostory', url: 'https://unsplash.com/@12photography' }, tags: ['shelter','dog'] },
];
