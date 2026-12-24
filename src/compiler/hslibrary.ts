// Functions of the Haskell library that programs may use without writing them, in the same language. They are lazy
// where the ones of GHC are; `self` stands for an operator, whose name cannot be written as one.
export const HS_LIBRARY: Record<string, string> = {
  not: `not :: Bool -> Bool
not b = if b then False else True`,
  id: `id :: a -> a
id x = x`,
  const: `const :: a -> b -> a
const x _ = x`,
  flip: `flip :: (a -> b -> c) -> b -> a -> c
flip f x y = f y x`,
  '.': `self :: (b -> c) -> (a -> b) -> a -> c
self f g x = f (g x)`,
  subtract: `subtract :: Int -> Int -> Int
subtract x y = y - x`,
  max: `max :: Int -> Int -> Int
max x y = if x <= y then y else x`,
  min: `min :: Int -> Int -> Int
min x y = if x <= y then x else y`,
  abs: `abs :: Int -> Int
abs n = if n < 0 then negate n else n`,
  even: `even :: Int -> Bool
even n = n \`mod\` 2 == 0`,
  odd: `odd :: Int -> Bool
odd n = n \`mod\` 2 /= 0`,
  head: `head :: [a] -> a
head (x:_) = x
head [] = error "head []"`,
  tail: `tail :: [a] -> [a]
tail (_:xs) = xs
tail [] = error "tail []"`,
  last: `last :: [a] -> a
last [x] = x
last (_:xs) = last xs
last [] = error "last []"`,
  null: `null :: [a] -> Bool
null [] = True
null (_:_) = False`,
  length: `length :: [a] -> Int
length xs = go xs 0
  where
    go :: [b] -> Int -> Int
    go [] !n = n
    go (_:ys) !n = go ys (n + 1)`,
  '++': `self :: [a] -> [a] -> [a]
self [] ys = ys
self (x:xs) ys = x : self xs ys`,
  '!!': `self :: [a] -> Int -> a
self xs n
  | n < 0 = error "!!"
  | otherwise = go xs n
  where
    go :: [b] -> Int -> b
    go [] _ = error "!!"
    go (y:ys) k = if k == 0 then y else go ys (k - 1)`,
  map: `map :: (a -> b) -> [a] -> [b]
map _ [] = []
map f (x:xs) = f x : map f xs`,
  filter: `filter :: (a -> Bool) -> [a] -> [a]
filter _ [] = []
filter p (x:xs) = if p x then x : filter p xs else filter p xs`,
  foldr: `foldr :: (a -> b -> b) -> b -> [a] -> b
foldr f z xs = go xs
  where
    go [] = z
    go (y:ys) = f y (go ys)`,
  foldl: `foldl :: (b -> a -> b) -> b -> [a] -> b
foldl _ z [] = z
foldl f z (x:xs) = foldl f (f z x) xs`,
  "foldl'": `foldl' :: (b -> a -> b) -> b -> [a] -> b
foldl' _ z [] = z
foldl' f z (x:xs) = z \`seq\` foldl' f (f z x) xs`,
  sum: `sum :: [Int] -> Int
sum xs = foldl' (+) 0 xs`,
  product: `product :: [Int] -> Int
product xs = foldl' (*) 1 xs`,
  and: `and :: [Bool] -> Bool
and [] = True
and (x:xs) = x && and xs`,
  or: `or :: [Bool] -> Bool
or [] = False
or (x:xs) = x || or xs`,
  any: `any :: (a -> Bool) -> [a] -> Bool
any _ [] = False
any p (x:xs) = p x || any p xs`,
  all: `all :: (a -> Bool) -> [a] -> Bool
all _ [] = True
all p (x:xs) = p x && all p xs`,
  elem: `elem :: Int -> [Int] -> Bool
elem _ [] = False
elem x (y:ys) = x == y || elem x ys`,
  concat: `concat :: [[a]] -> [a]
concat [] = []
concat (xs:rest) = xs ++ concat rest`,
  concatMap: `concatMap :: (a -> [b]) -> [a] -> [b]
concatMap _ [] = []
concatMap f (x:xs) = f x ++ concatMap f xs`,
  reverse: `reverse :: [a] -> [a]
reverse xs = go xs []
  where
    go [] done = done
    go (y:ys) done = go ys (y : done)`,
  take: `take :: Int -> [a] -> [a]
take n xs = if n <= 0 then [] else go n xs
  where
    go :: Int -> [b] -> [b]
    go _ [] = []
    go k (y:ys) = if k == 1 then [y] else y : go (k - 1) ys`,
  drop: `drop :: Int -> [a] -> [a]
drop n xs = if n <= 0 then xs else go n xs
  where
    go :: Int -> [b] -> [b]
    go _ [] = []
    go k (_:ys) = if k == 1 then ys else go (k - 1) ys`,
  takeWhile: `takeWhile :: (a -> Bool) -> [a] -> [a]
takeWhile _ [] = []
takeWhile p (x:xs) = if p x then x : takeWhile p xs else []`,
  dropWhile: `dropWhile :: (a -> Bool) -> [a] -> [a]
dropWhile _ [] = []
dropWhile p (x:xs) = if p x then dropWhile p xs else x : xs`,
  zipWith: `zipWith :: (a -> b -> c) -> [a] -> [b] -> [c]
zipWith f (x:xs) (y:ys) = f x y : zipWith f xs ys
zipWith _ _ _ = []`,
  iterate: `iterate :: (a -> a) -> a -> [a]
iterate f x = x : iterate f (f x)`,
  repeat: `repeat :: a -> [a]
repeat x = xs where xs = x : xs`,
  replicate: `replicate :: Int -> a -> [a]
replicate n x = if n <= 0 then [] else x : replicate (n - 1) x`,
  cycle: `cycle :: [a] -> [a]
cycle [] = error "cycle []"
cycle xs = again where again = xs ++ again`,
  enumFrom: `enumFrom :: Int -> [Int]
enumFrom !a = a : enumFrom (a + 1)`,
  enumFromTo: `enumFromTo :: Int -> Int -> [Int]
enumFromTo a b = if a > b then [] else a : enumFromTo (a + 1) b`,
};
