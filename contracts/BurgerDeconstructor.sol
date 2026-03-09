// SPDX-License-Identifier: BSD-3-Clause
pragma solidity ^0.8.30;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IMCV2_Bond} from "./interfaces/IMCV2_Bond.sol";

contract BurgerDeconstructor is EIP712, Ownable {
    using SafeERC20 for IERC20;

    error BurgerDeconstructor__InvalidParams(string param);
    error BurgerDeconstructor__InvalidSignature();
    error BurgerDeconstructor__SignatureExpired();
    error BurgerDeconstructor__AlreadyDeconstructed(uint256 burgerId);
    error BurgerDeconstructor__SlippageExceeded(uint256 totalChefSpent, uint256 maxChefCost);

    struct IngredientToken {
        address token;
        uint256 amount;
    }

    bytes32 public constant INGREDIENT_TOKEN_TYPEHASH =
        keccak256("IngredientToken(address token,uint256 amount)");

    bytes32 public constant DECONSTRUCT_TYPEHASH =
        keccak256(
            "Deconstruct(address player,uint256 burgerId,IngredientToken[] ingredients,uint256 maxChefCost,uint256 deadline)"
            "IngredientToken(address token,uint256 amount)"
        );

    IMCV2_Bond public constant BOND =
        IMCV2_Bond(0xc5a076cad94176c2996B32d8466Be1cE757FAa27);
    IERC20 public constant GRAMPUS =
        IERC20(0x856D602E73545deAA1491a3726cF628d49f74F51);
    IERC721 public constant BURGER_NFT =
        IERC721(0xf51998994C0256723274727e57331817A17810a0);
    address public constant DEAD_ADDRESS =
        0x000000000000000000000000000000000000dEaD;
    uint256 public constant GRAMPUS_FEE = 1000 * 10 ** 18;

    IERC20 public immutable CHEF;
    address public signer;
    address public treasuryWallet;

    event BurgerDeconstructed(
        address indexed player,
        uint256 indexed burgerId,
        uint256 totalChefSpent,
        uint40 timestamp
    );
    event SignerUpdated(address indexed oldSigner, address indexed newSigner);
    event TreasuryWalletUpdated(
        address indexed oldWallet,
        address indexed newWallet
    );

    constructor(
        address _signer,
        address _chef,
        address _treasuryWallet
    ) EIP712("BurgerDeconstructor", "1") Ownable(msg.sender) {
        if (_signer == address(0))
            revert BurgerDeconstructor__InvalidParams("signer");
        if (_chef == address(0))
            revert BurgerDeconstructor__InvalidParams("chef");
        if (_treasuryWallet == address(0))
            revert BurgerDeconstructor__InvalidParams("treasuryWallet");

        signer = _signer;
        CHEF = IERC20(_chef);
        treasuryWallet = _treasuryWallet;

        IERC20(_chef).forceApprove(address(BOND), type(uint256).max);
    }

    // MARK: - Admin

    function updateSigner(address _newSigner) external onlyOwner {
        if (_newSigner == address(0))
            revert BurgerDeconstructor__InvalidParams("signer");
        address old = signer;
        signer = _newSigner;
        emit SignerUpdated(old, _newSigner);
    }

    function updateTreasuryWallet(address _newWallet) external onlyOwner {
        if (_newWallet == address(0))
            revert BurgerDeconstructor__InvalidParams("treasuryWallet");
        address old = treasuryWallet;
        treasuryWallet = _newWallet;
        emit TreasuryWalletUpdated(old, _newWallet);
    }

    function withdrawToken(address token, uint256 amount) external onlyOwner {
        if (amount == 0) revert BurgerDeconstructor__InvalidParams("amount");
        IERC20(token).safeTransfer(msg.sender, amount);
    }

    // MARK: - Deconstruct

    /**
     * @notice Deconstruct a burger NFT and mint ingredient tokens to the player.
     *
     *  Flow (requires player to pre-approve GRAMPUS + NFT for this contract):
     *    1. Collect GRAMPUS_FEE from player → treasuryWallet
     *    2. Burn the burger NFT (transfer to dead address)
     *    3. Mint ingredient tokens to the player via MCV2 Bond (funded by CHEF held in this contract)
     *    4. Enforce slippage: revert if total CHEF spent exceeds maxChefCost
     *
     * @param burgerId    The ERC-721 tokenId of the Rolling Burger NFT to burn
     * @param ingredients Array of (token, amount) – amount is tokensToMint on the Bond curve
     * @param maxChefCost Server-signed cap on total CHEF the contract may spend (frontrun protection)
     * @param deadline    Timestamp after which the signature expires
     * @param signature   EIP-712 signature from the authorized signer
     */
    function deconstruct(
        uint256 burgerId,
        IngredientToken[] calldata ingredients,
        uint256 maxChefCost,
        uint256 deadline,
        bytes calldata signature
    ) external {
        if (ingredients.length == 0)
            revert BurgerDeconstructor__InvalidParams("ingredients");
        if (maxChefCost == 0)
            revert BurgerDeconstructor__InvalidParams("maxChefCost");
        if (block.timestamp > deadline)
            revert BurgerDeconstructor__SignatureExpired();
        if (BURGER_NFT.ownerOf(burgerId) == DEAD_ADDRESS)
            revert BurgerDeconstructor__AlreadyDeconstructed(burgerId);

        address player = msg.sender;

        bytes32 structHash = _hashDeconstruct(
            player,
            burgerId,
            ingredients,
            maxChefCost,
            deadline
        );
        bytes32 digest = _hashTypedDataV4(structHash);
        address recovered = ECDSA.recover(digest, signature);
        if (recovered != signer) revert BurgerDeconstructor__InvalidSignature();

        // Interactions
        GRAMPUS.safeTransferFrom(player, treasuryWallet, GRAMPUS_FEE);
        BURGER_NFT.transferFrom(player, DEAD_ADDRESS, burgerId);

        uint256 totalChefSpent;
        for (uint256 i = 0; i < ingredients.length; ) {
            totalChefSpent += BOND.mint(
                ingredients[i].token,
                ingredients[i].amount,
                type(uint256).max,
                player
            );
            unchecked {
                ++i;
            }
        }

        if (totalChefSpent > maxChefCost)
            revert BurgerDeconstructor__SlippageExceeded(totalChefSpent, maxChefCost);

        emit BurgerDeconstructed(
            player,
            burgerId,
            totalChefSpent,
            uint40(block.timestamp)
        );
    }

    // MARK: - View helpers

    function getDigest(
        address player,
        uint256 burgerId,
        IngredientToken[] calldata ingredients,
        uint256 maxChefCost,
        uint256 deadline
    ) external view returns (bytes32) {
        return
            _hashTypedDataV4(
                _hashDeconstruct(player, burgerId, ingredients, maxChefCost, deadline)
            );
    }

    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // MARK: - Internal

    function _hashDeconstruct(
        address player,
        uint256 burgerId,
        IngredientToken[] calldata ingredients,
        uint256 maxChefCost,
        uint256 deadline
    ) internal pure returns (bytes32) {
        bytes32[] memory hashes = new bytes32[](ingredients.length);
        for (uint256 i = 0; i < ingredients.length; ) {
            hashes[i] = keccak256(
                abi.encode(
                    INGREDIENT_TOKEN_TYPEHASH,
                    ingredients[i].token,
                    ingredients[i].amount
                )
            );
            unchecked {
                ++i;
            }
        }
        return
            keccak256(
                abi.encode(
                    DECONSTRUCT_TYPEHASH,
                    player,
                    burgerId,
                    keccak256(abi.encodePacked(hashes)),
                    maxChefCost,
                    deadline
                )
            );
    }
}
