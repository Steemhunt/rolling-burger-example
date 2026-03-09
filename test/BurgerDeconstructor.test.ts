import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import { network } from "hardhat";
import { getContract, erc20Abi, keccak256, toHex } from "viem";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const DEAD_ADDRESS = "0x000000000000000000000000000000000000dEaD";
const BOND_ADDRESS = "0xc5a076cad94176c2996B32d8466Be1cE757FAa27";
const BOND_PERIPHERY_ADDRESS = "0x492C412369Db76C9cdD9939e6C521579301473a3";
const HUNT_TOKEN = "0x37f0c2915CeCC7e977183B8543Fc0864d03E064C";
const GRAMPUS_TOKEN = "0x856D602E73545deAA1491a3726cF628d49f74F51";
const BURGER_NFT_ADDRESS = "0xf51998994c0256723274727e57331817a17810a0";

// HUNT-backed Bond tokens on Base (used as ingredient tokens)
const SIGNET_TOKEN = "0xDF2B673Ec06d210C8A8Be89441F8de60B5C679c9";
const MT_TOKEN = "0xFf45161474C39cB00699070Dd49582e417b57a7E";

const HUNT_WHALE = "0xCB3f3e0E992435390e686D7b638FCb8baBa6c5c7";
const INITIAL_HUNT_BALANCE = 10_000n * 10n ** 18n;
const GRAMPUS_FEE = 1000n * 10n ** 18n;
const GRAMPUS_BALANCE = 50_000n * 10n ** 18n;
const TREASURY_WALLET = "0xDcf411c55ADE9DD4D6E5389afBA10EE0bc051bb2";

const mockMintAbi = [
  {
    name: "mint",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

const nftAbi = [
  {
    name: "approve",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "tokenId", type: "uint256" },
    ],
    outputs: [],
  },
  {
    name: "setApprovalForAll",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "operator", type: "address" },
      { name: "approved", type: "bool" },
    ],
    outputs: [],
  },
  {
    name: "transferFrom",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "tokenId", type: "uint256" },
    ],
    outputs: [],
  },
  {
    name: "ownerOf",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ name: "", type: "address" }],
  },
  {
    name: "balanceOf",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "mint",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "tokenId", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

describe("BurgerDeconstructor", async function () {
  const connection = await network.connect("baseFork");
  const { viem, networkHelpers } = connection;
  const { impersonateAccount, stopImpersonatingAccount, time, setCode } = networkHelpers;

  const bondAbi = [
    {
      name: "getReserveForToken",
      type: "function",
      stateMutability: "view",
      inputs: [
        { name: "token", type: "address" },
        { name: "tokensToMint", type: "uint256" },
      ],
      outputs: [
        { name: "reserveAmount", type: "uint256" },
        { name: "royalty", type: "uint256" },
      ],
    },
  ] as const;

  async function estimateTokenAmount(token: `0x${string}`, huntAmount: bigint) {
    const publicClient = await viem.getPublicClient();
    const bondPeriphery = getContract({
      address: BOND_PERIPHERY_ADDRESS,
      abi: [
        {
          name: "getTokensForReserve",
          type: "function",
          stateMutability: "view",
          inputs: [
            { name: "tokenAddress", type: "address" },
            { name: "reserveAmount", type: "uint256" },
            { name: "useCeilDivision", type: "bool" },
          ],
          outputs: [
            { name: "tokensToMint", type: "uint256" },
            { name: "reserveAddress", type: "address" },
          ],
        },
      ] as const,
      client: publicClient,
    });
    const [tokensToMint] = await bondPeriphery.read.getTokensForReserve([token, huntAmount, true]);
    return tokensToMint;
  }

  async function estimateChefCost(ingredients: { token: `0x${string}`; amount: bigint }[]) {
    const publicClient = await viem.getPublicClient();
    const bond = getContract({ address: BOND_ADDRESS, abi: bondAbi, client: publicClient });
    let total = 0n;
    for (const ing of ingredients) {
      const [reserveAmount, royalty] = await bond.read.getReserveForToken([ing.token, ing.amount]);
      total += reserveAmount + royalty;
    }
    return total;
  }

  async function signDeconstruct(
    contractAddress: `0x${string}`,
    player: `0x${string}`,
    burgerId: bigint,
    ingredients: { token: `0x${string}`; amount: bigint }[],
    maxChefCost: bigint,
    deadline: bigint,
    signerWallet: any
  ) {
    const chainId = await signerWallet.getChainId();
    return await signerWallet.signTypedData({
      domain: {
        name: "BurgerDeconstructor",
        version: "1",
        chainId,
        verifyingContract: contractAddress,
      },
      types: {
        Deconstruct: [
          { name: "player", type: "address" },
          { name: "burgerId", type: "uint256" },
          { name: "ingredients", type: "IngredientToken[]" },
          { name: "maxChefCost", type: "uint256" },
          { name: "deadline", type: "uint256" },
        ],
        IngredientToken: [
          { name: "token", type: "address" },
          { name: "amount", type: "uint256" },
        ],
      },
      primaryType: "Deconstruct",
      message: { player, burgerId, ingredients, maxChefCost, deadline },
    });
  }

  async function deployFixture() {
    const [owner, serverSigner, alice, bob] = await viem.getWalletClients();
    const publicClient = await viem.getPublicClient();

    // Deploy mock GRAMPUS code at the hardcoded address
    const tempGrampus = await viem.deployContract("MockERC20", ["GRAMPUS", "GRP"]);
    const grampusCode = await publicClient.getCode({ address: tempGrampus.address });
    await setCode(GRAMPUS_TOKEN, grampusCode!);

    // Deploy mock Rolling Burger NFT code at the hardcoded address
    const tempNft = await viem.deployContract("MockERC721", []);
    const nftCode = await publicClient.getCode({ address: tempNft.address });
    await setCode(BURGER_NFT_ADDRESS, nftCode!);

    // Deploy BurgerDeconstructor
    const deconstructor = await viem.deployContract("BurgerDeconstructor", [
      serverSigner.account.address,
      HUNT_TOKEN,
      TREASURY_WALLET,
    ]);

    // Fund contract with HUNT
    await impersonateAccount(HUNT_WHALE);
    const huntToken = getContract({ address: HUNT_TOKEN, abi: erc20Abi, client: owner });
    await huntToken.write.transfer([deconstructor.address, INITIAL_HUNT_BALANCE], {
      account: HUNT_WHALE,
    });
    await stopImpersonatingAccount(HUNT_WHALE);

    // Interact with GRAMPUS at the hardcoded address
    const grampusToken = getContract({
      address: GRAMPUS_TOKEN,
      abi: [...erc20Abi, ...mockMintAbi],
      client: owner,
    });

    // Interact with NFT at the hardcoded address
    const burgerNft = getContract({
      address: BURGER_NFT_ADDRESS,
      abi: nftAbi,
      client: owner,
    });

    // Mint GRAMPUS to alice and bob
    await grampusToken.write.mint([alice.account.address, GRAMPUS_BALANCE]);
    await grampusToken.write.mint([bob.account.address, GRAMPUS_BALANCE]);

    // Mint burger NFTs to alice (tokenIds: 42, 1, 2) and bob (tokenId: 100)
    await burgerNft.write.mint([alice.account.address, 42n]);
    await burgerNft.write.mint([alice.account.address, 1n]);
    await burgerNft.write.mint([alice.account.address, 2n]);
    await burgerNft.write.mint([bob.account.address, 100n]);

    // Alice: approve GRAMPUS + NFT for deconstructor
    await grampusToken.write.approve([deconstructor.address, GRAMPUS_BALANCE], {
      account: alice.account,
    });
    await burgerNft.write.setApprovalForAll([deconstructor.address, true], {
      account: alice.account,
    });

    // Bob: approve GRAMPUS + NFT for deconstructor
    await grampusToken.write.approve([deconstructor.address, GRAMPUS_BALANCE], {
      account: bob.account,
    });
    await burgerNft.write.setApprovalForAll([deconstructor.address, true], {
      account: bob.account,
    });

    const signetToken = getContract({ address: SIGNET_TOKEN, abi: erc20Abi, client: owner });
    const mtToken = getContract({ address: MT_TOKEN, abi: erc20Abi, client: owner });

    return {
      deconstructor,
      huntToken,
      grampusToken,
      burgerNft,
      signetToken,
      mtToken,
      owner,
      serverSigner,
      alice,
      bob,
    };
  }

  let deconstructor: any;
  let huntToken: any;
  let grampusToken: any;
  let burgerNft: any;
  let signetToken: any;
  let mtToken: any;
  let owner: any;
  let serverSigner: any;
  let alice: any;
  let bob: any;

  beforeEach(async function () {
    ({
      deconstructor,
      huntToken,
      grampusToken,
      burgerNft,
      signetToken,
      mtToken,
      owner,
      serverSigner,
      alice,
      bob,
    } = await networkHelpers.loadFixture(deployFixture));
  });

  // ─── Initialization ────────────────────────────────────────────────

  describe("Contract initialization", function () {
    it("should deploy with correct signer, CHEF, BOND, and treasury", async function () {
      assert.equal(
        (await deconstructor.read.signer()).toLowerCase(),
        serverSigner.account.address.toLowerCase()
      );
      assert.equal((await deconstructor.read.CHEF()).toLowerCase(), HUNT_TOKEN.toLowerCase());
      assert.equal((await deconstructor.read.BOND()).toLowerCase(), BOND_ADDRESS.toLowerCase());
      assert.equal(
        (await deconstructor.read.treasuryWallet()).toLowerCase(),
        TREASURY_WALLET.toLowerCase()
      );
    });

    it("should have hardcoded GRAMPUS, BURGER_NFT, and GRAMPUS_FEE", async function () {
      assert.equal(
        (await deconstructor.read.GRAMPUS()).toLowerCase(),
        GRAMPUS_TOKEN.toLowerCase()
      );
      assert.equal(
        (await deconstructor.read.BURGER_NFT()).toLowerCase(),
        BURGER_NFT_ADDRESS.toLowerCase()
      );
      assert.equal(await deconstructor.read.GRAMPUS_FEE(), GRAMPUS_FEE);
    });

    it("should revert with zero signer", async function () {
      await assert.rejects(
        viem.deployContract("BurgerDeconstructor", [ZERO_ADDRESS, HUNT_TOKEN, TREASURY_WALLET]),
        /BurgerDeconstructor__InvalidParams\("signer"\)/
      );
    });

    it("should revert with zero chef", async function () {
      await assert.rejects(
        viem.deployContract("BurgerDeconstructor", [
          serverSigner.account.address,
          ZERO_ADDRESS,
          TREASURY_WALLET,
        ]),
        /BurgerDeconstructor__InvalidParams\("chef"\)/
      );
    });

    it("should revert with zero treasury", async function () {
      await assert.rejects(
        viem.deployContract("BurgerDeconstructor", [
          serverSigner.account.address,
          HUNT_TOKEN,
          ZERO_ADDRESS,
        ]),
        /BurgerDeconstructor__InvalidParams\("treasuryWallet"\)/
      );
    });

    it("should have correct type hashes", async function () {
      assert.equal(
        await deconstructor.read.DECONSTRUCT_TYPEHASH(),
        keccak256(
          toHex(
            "Deconstruct(address player,uint256 burgerId,IngredientToken[] ingredients,uint256 maxChefCost,uint256 deadline)" +
              "IngredientToken(address token,uint256 amount)"
          )
        )
      );
      assert.equal(
        await deconstructor.read.INGREDIENT_TOKEN_TYPEHASH(),
        keccak256(toHex("IngredientToken(address token,uint256 amount)"))
      );
    });
  });

  // ─── Admin ─────────────────────────────────────────────────────────

  describe("Admin functions", function () {
    describe("updateSigner", function () {
      it("should update signer and emit event", async function () {
        const tx = deconstructor.write.updateSigner([alice.account.address], {
          account: owner.account,
        });
        await viem.assertions.emit(tx, deconstructor, "SignerUpdated");
        assert.equal(
          (await deconstructor.read.signer()).toLowerCase(),
          alice.account.address.toLowerCase()
        );
      });

      it("should revert for non-owner", async function () {
        await assert.rejects(
          deconstructor.write.updateSigner([alice.account.address], { account: alice.account }),
          /OwnableUnauthorizedAccount/
        );
      });

      it("should revert for zero address", async function () {
        await assert.rejects(
          deconstructor.write.updateSigner([ZERO_ADDRESS], { account: owner.account }),
          /BurgerDeconstructor__InvalidParams\("signer"\)/
        );
      });
    });

    describe("updateTreasuryWallet", function () {
      it("should update treasury and emit event", async function () {
        const tx = deconstructor.write.updateTreasuryWallet([bob.account.address], {
          account: owner.account,
        });
        await viem.assertions.emit(tx, deconstructor, "TreasuryWalletUpdated");
        assert.equal(
          (await deconstructor.read.treasuryWallet()).toLowerCase(),
          bob.account.address.toLowerCase()
        );
      });

      it("should revert for non-owner", async function () {
        await assert.rejects(
          deconstructor.write.updateTreasuryWallet([bob.account.address], {
            account: alice.account,
          }),
          /OwnableUnauthorizedAccount/
        );
      });

      it("should revert for zero address", async function () {
        await assert.rejects(
          deconstructor.write.updateTreasuryWallet([ZERO_ADDRESS], { account: owner.account }),
          /BurgerDeconstructor__InvalidParams\("treasuryWallet"\)/
        );
      });
    });

    describe("withdrawToken", function () {
      it("should withdraw HUNT to owner", async function () {
        const amount = 500n * 10n ** 18n;
        const before = await huntToken.read.balanceOf([owner.account.address]);
        await deconstructor.write.withdrawToken([HUNT_TOKEN, amount], { account: owner.account });
        const after = await huntToken.read.balanceOf([owner.account.address]);
        assert.equal(after, before + amount);
      });

      it("should revert for non-owner", async function () {
        await assert.rejects(
          deconstructor.write.withdrawToken([HUNT_TOKEN, 100n], { account: alice.account }),
          /OwnableUnauthorizedAccount/
        );
      });

      it("should revert for zero amount", async function () {
        await assert.rejects(
          deconstructor.write.withdrawToken([HUNT_TOKEN, 0n], { account: owner.account }),
          /BurgerDeconstructor__InvalidParams\("amount"\)/
        );
      });
    });
  });

  // ─── Deconstruct ───────────────────────────────────────────────────

  describe("deconstruct", function () {
    const BURGER_ID = 42n;

    it("should collect GRAMPUS fee and send to treasury", async function () {
      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 100n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const ingredients = [{ token: SIGNET_TOKEN as `0x${string}`, amount: tokensToMint }];
      const maxChefCost = (await estimateChefCost(ingredients)) * 2n;

      const signature = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      const treasuryBefore = await grampusToken.read.balanceOf([TREASURY_WALLET]);
      const aliceGrampusBefore = await grampusToken.read.balanceOf([alice.account.address]);

      await deconstructor.write.deconstruct(
        [BURGER_ID, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, signature],
        { account: alice.account }
      );

      const treasuryAfter = await grampusToken.read.balanceOf([TREASURY_WALLET]);
      const aliceGrampusAfter = await grampusToken.read.balanceOf([alice.account.address]);

      assert.equal(treasuryAfter - treasuryBefore, GRAMPUS_FEE);
      assert.equal(aliceGrampusBefore - aliceGrampusAfter, GRAMPUS_FEE);
    });

    it("should burn the burger NFT (transfer to dead address)", async function () {
      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 10n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const ingredients = [{ token: SIGNET_TOKEN as `0x${string}`, amount: tokensToMint }];
      const maxChefCost = (await estimateChefCost(ingredients)) * 2n;

      const signature = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      assert.equal(
        (await burgerNft.read.ownerOf([BURGER_ID])).toLowerCase(),
        alice.account.address.toLowerCase()
      );

      await deconstructor.write.deconstruct(
        [BURGER_ID, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, signature],
        { account: alice.account }
      );

      assert.equal(
        (await burgerNft.read.ownerOf([BURGER_ID])).toLowerCase(),
        DEAD_ADDRESS.toLowerCase()
      );
    });

    it("should mint ingredient tokens to player via Bond", async function () {
      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 100n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const ingredients = [{ token: SIGNET_TOKEN as `0x${string}`, amount: tokensToMint }];
      const maxChefCost = (await estimateChefCost(ingredients)) * 2n;

      const signature = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      const signetBefore = await signetToken.read.balanceOf([alice.account.address]);

      const tx = deconstructor.write.deconstruct(
        [BURGER_ID, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, signature],
        { account: alice.account }
      );
      await viem.assertions.emit(tx, deconstructor, "BurgerDeconstructed");

      const signetAfter = await signetToken.read.balanceOf([alice.account.address]);
      assert.equal(signetAfter - signetBefore, tokensToMint);
    });

    it("should mint multiple ingredient tokens in one call", async function () {
      const signetAmount = await estimateTokenAmount(SIGNET_TOKEN, 50n * 10n ** 18n);
      const mtAmount = await estimateTokenAmount(MT_TOKEN, 50n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const ingredients = [
        { token: SIGNET_TOKEN as `0x${string}`, amount: signetAmount },
        { token: MT_TOKEN as `0x${string}`, amount: mtAmount },
      ];
      const maxChefCost = (await estimateChefCost(ingredients)) * 2n;

      const signature = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      const signetBefore = await signetToken.read.balanceOf([alice.account.address]);
      const mtBefore = await mtToken.read.balanceOf([alice.account.address]);

      await deconstructor.write.deconstruct(
        [BURGER_ID, [[SIGNET_TOKEN, signetAmount], [MT_TOKEN, mtAmount]], maxChefCost, deadline, signature],
        { account: alice.account }
      );

      assert.equal(
        (await signetToken.read.balanceOf([alice.account.address])) - signetBefore,
        signetAmount
      );
      assert.equal(
        (await mtToken.read.balanceOf([alice.account.address])) - mtBefore,
        mtAmount
      );
    });

    it("should spend HUNT from the contract", async function () {
      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 100n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const ingredients = [{ token: SIGNET_TOKEN as `0x${string}`, amount: tokensToMint }];
      const maxChefCost = (await estimateChefCost(ingredients)) * 2n;

      const signature = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      const huntBefore = await huntToken.read.balanceOf([deconstructor.address]);
      await deconstructor.write.deconstruct(
        [BURGER_ID, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, signature],
        { account: alice.account }
      );
      const huntAfter = await huntToken.read.balanceOf([deconstructor.address]);
      assert.ok(huntBefore > huntAfter);
    });

    it("should revert when NFT already burned (deconstructed)", async function () {
      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 10n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const ingredients = [{ token: SIGNET_TOKEN as `0x${string}`, amount: tokensToMint }];
      const maxChefCost = (await estimateChefCost(ingredients)) * 2n;

      const sig1 = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      assert.equal(
        (await burgerNft.read.ownerOf([BURGER_ID])).toLowerCase(),
        alice.account.address.toLowerCase()
      );

      await deconstructor.write.deconstruct(
        [BURGER_ID, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, sig1],
        { account: alice.account }
      );

      assert.equal(
        (await burgerNft.read.ownerOf([BURGER_ID])).toLowerCase(),
        DEAD_ADDRESS.toLowerCase()
      );

      const sig2 = await signDeconstruct(
        deconstructor.address,
        bob.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      await assert.rejects(
        deconstructor.write.deconstruct(
          [BURGER_ID, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, sig2],
          { account: bob.account }
        ),
        /BurgerDeconstructor__AlreadyDeconstructed/
      );
    });

    it("should revert with expired deadline", async function () {
      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 10n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) - 1n;
      const ingredients = [{ token: SIGNET_TOKEN as `0x${string}`, amount: tokensToMint }];
      const maxChefCost = 1000n * 10n ** 18n;

      const signature = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      await assert.rejects(
        deconstructor.write.deconstruct(
          [BURGER_ID, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, signature],
          { account: alice.account }
        ),
        /BurgerDeconstructor__SignatureExpired/
      );
    });

    it("should revert with invalid signer", async function () {
      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 10n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const ingredients = [{ token: SIGNET_TOKEN as `0x${string}`, amount: tokensToMint }];
      const maxChefCost = 1000n * 10n ** 18n;

      const signature = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        alice // wrong signer
      );

      await assert.rejects(
        deconstructor.write.deconstruct(
          [BURGER_ID, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, signature],
          { account: alice.account }
        ),
        /BurgerDeconstructor__InvalidSignature/
      );
    });

    it("should revert when wrong player tries to use signature", async function () {
      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 10n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const ingredients = [{ token: SIGNET_TOKEN as `0x${string}`, amount: tokensToMint }];
      const maxChefCost = 1000n * 10n ** 18n;

      const signature = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      await assert.rejects(
        deconstructor.write.deconstruct(
          [BURGER_ID, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, signature],
          { account: bob.account }
        ),
        /BurgerDeconstructor__InvalidSignature/
      );
    });

    it("should revert with tampered ingredient amounts", async function () {
      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 10n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const ingredients = [{ token: SIGNET_TOKEN as `0x${string}`, amount: tokensToMint }];
      const maxChefCost = 1000n * 10n ** 18n;

      const signature = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      await assert.rejects(
        deconstructor.write.deconstruct(
          [BURGER_ID, [[SIGNET_TOKEN, tokensToMint * 2n]], maxChefCost, deadline, signature],
          { account: alice.account }
        ),
        /BurgerDeconstructor__InvalidSignature/
      );
    });

    it("should revert with empty ingredients", async function () {
      const deadline = BigInt(await time.latest()) + 3600n;
      const maxChefCost = 1000n * 10n ** 18n;
      const signature = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        [],
        maxChefCost,
        deadline,
        serverSigner
      );

      await assert.rejects(
        deconstructor.write.deconstruct([BURGER_ID, [], maxChefCost, deadline, signature], {
          account: alice.account,
        }),
        /BurgerDeconstructor__InvalidParams\("ingredients"\)/
      );
    });

    it("should allow different burgers for the same player", async function () {
      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 10n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const ingredients = [{ token: SIGNET_TOKEN as `0x${string}`, amount: tokensToMint }];
      const maxChefCost = (await estimateChefCost(ingredients)) * 2n;

      const sig1 = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        1n,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      const sig2 = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        2n,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      const before = await signetToken.read.balanceOf([alice.account.address]);

      await deconstructor.write.deconstruct(
        [1n, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, sig1],
        { account: alice.account }
      );
      await deconstructor.write.deconstruct(
        [2n, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, sig2],
        { account: alice.account }
      );

      const after = await signetToken.read.balanceOf([alice.account.address]);
      assert.equal(after - before, tokensToMint * 2n);

      assert.equal(
        (await burgerNft.read.ownerOf([1n])).toLowerCase(),
        DEAD_ADDRESS.toLowerCase()
      );
      assert.equal(
        (await burgerNft.read.ownerOf([2n])).toLowerCase(),
        DEAD_ADDRESS.toLowerCase()
      );
    });

    it("should revert when contract has insufficient HUNT", async function () {
      await deconstructor.write.withdrawToken([HUNT_TOKEN, INITIAL_HUNT_BALANCE], {
        account: owner.account,
      });

      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 10n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const ingredients = [{ token: SIGNET_TOKEN as `0x${string}`, amount: tokensToMint }];
      const maxChefCost = 1000n * 10n ** 18n;

      const signature = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      await assert.rejects(
        deconstructor.write.deconstruct(
          [BURGER_ID, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, signature],
          { account: alice.account }
        )
      );
    });

    it("should revert when totalChefSpent exceeds maxChefCost (slippage protection)", async function () {
      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 100n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const ingredients = [{ token: SIGNET_TOKEN as `0x${string}`, amount: tokensToMint }];
      const maxChefCost = 1n; // absurdly low cap

      const signature = await signDeconstruct(
        deconstructor.address,
        alice.account.address,
        BURGER_ID,
        ingredients,
        maxChefCost,
        deadline,
        serverSigner
      );

      await assert.rejects(
        deconstructor.write.deconstruct(
          [BURGER_ID, [[SIGNET_TOKEN, tokensToMint]], maxChefCost, deadline, signature],
          { account: alice.account }
        ),
        /BurgerDeconstructor__SlippageExceeded/
      );
    });
  });

  // ─── View helpers ──────────────────────────────────────────────────

  describe("View helpers", function () {
    it("getDigest should return valid digest", async function () {
      const tokensToMint = await estimateTokenAmount(SIGNET_TOKEN, 10n * 10n ** 18n);
      const deadline = BigInt(await time.latest()) + 3600n;
      const maxChefCost = 500n * 10n ** 18n;
      const digest = await deconstructor.read.getDigest([
        alice.account.address,
        42n,
        [[SIGNET_TOKEN, tokensToMint]],
        maxChefCost,
        deadline,
      ]);
      assert.equal(digest.length, 66);
      assert.ok(digest.startsWith("0x"));
    });

    it("DOMAIN_SEPARATOR should be consistent", async function () {
      const ds1 = await deconstructor.read.DOMAIN_SEPARATOR();
      const ds2 = await deconstructor.read.DOMAIN_SEPARATOR();
      assert.equal(ds1, ds2);
    });
  });
});
